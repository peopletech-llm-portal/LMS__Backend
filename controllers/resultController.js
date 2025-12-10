const Exam = require('../models/Exam');
const User = require('../models/User');
const mongoose = require('mongoose');
const ExamSubmission = require('../models/ExamSubmission');
const { calculateTotalMarks, applyQualificationAndGrade } = require('../utils/examGrading');

const normalizeId = (value) => {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  return String(value);
};

const asAnswerMap = (answersPayload = []) => {
  if (!answersPayload) return new Map();

  if (Array.isArray(answersPayload)) {
    return new Map(
      answersPayload
        .filter((entry) => entry && entry.questionId)
        .map((entry) => [normalizeId(entry.questionId), entry])
    );
  }

  if (typeof answersPayload === 'object') {
    return new Map(
      Object.entries(answersPayload).map(([questionId, entry]) => [normalizeId(questionId), entry])
    );
  }

  return new Map();
};

exports.submitCodingExam = async (req, res) => {
  try {
    const {
      examId,
      answers,
      cheatingLogs,
      violationCount,
      cheatingDetected,
      submissionReason
    } = req.body || {};

    const studentId = req.user.id;

    if (!examId) {
      return res.status(400).json({ success: false, message: 'examId is required' });
    }

    if (!answers) {
      return res.status(400).json({ success: false, message: 'answers payload is required' });
    }

    const exam = await Exam.findById(examId);
    if (!exam) {
      return res.status(404).json({ success: false, message: 'Exam not found' });
    }

    const codingQuestions = (exam.questions || []).filter((q) => q.type === 'coding');
    if (!codingQuestions.length) {
      return res.status(400).json({ success: false, message: 'Exam does not contain coding questions' });
    }

    let submission = await ExamSubmission.findOne({ exam: examId, student: studentId });
    if (!submission) {
      submission = new ExamSubmission({
        exam: examId,
        student: studentId,
        status: 'in_progress',
        startedAt: new Date(),
        answers: [],
      });
    }

    submission.status = 'submitted';
    submission.submitted = true;
    submission.submittedAt = submission.submittedAt || new Date();
    if (submission.startedAt) {
      submission.timeSpent = Math.floor((new Date() - submission.startedAt) / 1000);
    } else {
      submission.startedAt = new Date();
      submission.timeSpent = 0;
    }
    submission.awaitingEvaluation = false;

    // Handle cheating logs
    if (Array.isArray(cheatingLogs)) {
      submission.cheatingLogs = cheatingLogs.map((log) => ({
        time: log?.time ? new Date(log.time) : new Date(),
        type: log?.type ? String(log.type).slice(0, 120) : 'Violation',
        details: log?.details ? String(log.details).slice(0, 500) : '',
      }));
      submission.markModified('cheatingLogs');
    }

    if (typeof violationCount === 'number' && violationCount >= 0) {
      submission.violationCount = Math.floor(violationCount);
    }

    if (submissionReason) {
      submission.submissionReason = String(submissionReason).slice(0, 200);
    }

    const isAutoSubmit = submissionReason &&
      (String(submissionReason).toLowerCase().includes('auto') ||
        String(submissionReason).toLowerCase().includes('violation'));

    if (typeof cheatingDetected === 'boolean') {
      submission.cheatingDetected = cheatingDetected;
    } else if (isAutoSubmit || (Array.isArray(cheatingLogs) && cheatingLogs.length > 0) ||
      (typeof violationCount === 'number' && violationCount >= 3)) {
      submission.cheatingDetected = true;
    }

    const answerMap = asAnswerMap(answers);
    if (
      answerMap.size === 0 &&
      codingQuestions.length === 1 &&
      answers &&
      typeof answers === 'object' &&
      !Array.isArray(answers)
    ) {
      const fallbackQuestionId = normalizeId(codingQuestions[0].id || codingQuestions[0]._id);
      answerMap.set(fallbackQuestionId, answers);
    }

    for (const question of codingQuestions) {
      // Prefer the stable question.id string when present, but be tolerant of either id/_id
      const questionIdPreferred = normalizeId(question.id || question._id);
      const questionIdById = normalizeId(question.id);
      const questionIdByObjectId = normalizeId(question._id);

      // Look up the payload using any of the possible identifiers that might have been sent
      // from the frontend (some flows used _id, others the custom id field).
      let payload =
        answerMap.get(questionIdPreferred) ||
        (questionIdById && answerMap.get(questionIdById)) ||
        (questionIdByObjectId && answerMap.get(questionIdByObjectId)) ||
        {};

      const rawCode = payload.code ?? payload.source ?? '';
      const language = payload.language || question.language || 'javascript';

      let submissionCode = typeof rawCode === 'string' ? rawCode : '';

      // Use the same preferred ID when storing the answer, so future lookups are consistent
      const storedQuestionId = questionIdPreferred;

      let answerEntry = submission.answers.find(
        (answer) => normalizeId(answer.questionId) === storedQuestionId
      );

      if (!answerEntry) {
        answerEntry = {
          questionId: storedQuestionId,
          questionType: 'coding',
          marksMax: question.marks || 1,
        };
        submission.answers.push(answerEntry);
      }

      // Try to find the latest submission for this question
      // Try to find the latest submission for this question using any of the id variants
      const questionIdCandidates = [questionIdPreferred, questionIdById, questionIdByObjectId].filter(Boolean);

      console.log('[submitCodingExam] Looking for submission:', {
        studentId,
        questionIdCandidates,
        language
      });

      const latestSubmission = await mongoose.model('Submission').findOne({
        userId: studentId,
        questionId: { $in: questionIdCandidates },
        language: language
      }).sort({ createdAt: -1 });

      console.log('[submitCodingExam] Found submission:', latestSubmission ? {
        id: latestSubmission._id,
        questionId: latestSubmission.questionId,
        hasSource: !!latestSubmission.source,
        sourceLength: latestSubmission.source?.length,
        passed: latestSubmission.passed,
        total: latestSubmission.total
      } : null);

      const testCases = Array.isArray(question.testCases) ? question.testCases : [];

      answerEntry.code = submissionCode;
      answerEntry.language = language;
      answerEntry.marksMax = question.marks || 1;

      if (latestSubmission) {
        // Use the results from the judge submission
        // CRITICAL: If payload didn't have code, retrieve it from the submission
        if (!answerEntry.code && latestSubmission.source) {
          answerEntry.code = latestSubmission.source;
        }
        if (!answerEntry.language && latestSubmission.language) {
          answerEntry.language = latestSubmission.language;
        }

        answerEntry.judge0Status = latestSubmission.status || 'Submitted';
        answerEntry.judge0Output = ''; // Could store stdout if needed
        answerEntry.testCasesPassed = latestSubmission.passed || 0;
        answerEntry.testCasesFailed = (latestSubmission.total || 0) - (latestSubmission.passed || 0);
        answerEntry.testCaseResults = latestSubmission.results || [];

        // ✅ FIX: Award proportional marks based on test case pass rate
        // Example: 2/3 tests passed → (2/3) * marksMax
        const testCasePassRate = latestSubmission.total > 0
          ? latestSubmission.passed / latestSubmission.total
          : 0;
        answerEntry.marksObtained = Math.round(testCasePassRate * answerEntry.marksMax * 100) / 100;
        answerEntry.isCorrect = latestSubmission.passed === latestSubmission.total;
      } else {
        // No submission found (maybe only saved locally but not run?)
        answerEntry.judge0Status = 'Submitted';
        answerEntry.judge0Output = '';
        answerEntry.testCasesPassed = 0;
        answerEntry.testCasesFailed = testCases.length;
        answerEntry.testCaseResults = [];
        answerEntry.marksObtained = 0;
        answerEntry.isCorrect = false;
      }
    }

    submission.markModified('answers');

    calculateTotalMarks(submission);
    submission.totalMarks = submission.totalMarksMax;
    submission.score = submission.totalMarksObtained;

    await applyQualificationAndGrade(submission);

    // ✅ Mark as graded since all coding questions are auto-evaluated
    submission.status = 'graded';
    submission.gradedAt = new Date();

    await submission.save();

    return res.status(200).json({
      success: true,
      message: 'Exam submitted successfully',
      data: {
        submissionId: submission._id,
        marksObtained: submission.totalMarksObtained,
        totalMarks: submission.totalMarksMax,
        percentage: submission.percentage,
        grade: submission.grade,
        qualified: submission.qualified,
      },
    });
  } catch (err) {
    console.error('Error in submitCodingExam:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to submit exam',
      error: err.message,
    });
  }
};
