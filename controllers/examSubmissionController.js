const ExamSubmission = require('../models/ExamSubmission');
const Exam = require('../models/Exam');
const axios = require('axios');
const { calculateTotalMarks, applyQualificationAndGrade } = require('../utils/examGrading');

// Fisher-Yates shuffle algorithm
const shuffleArray = (array) => {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

// Start an exam
// Start/resume an exam for the logged-in student
exports.startExam = async (req, res) => {
  try {
    const { examId } = req.params;
    const studentId = req.user.id;

    if (req.user.role !== "Student") {
      return res.status(403).json({ success: false, message: "Only students can start exams" });
    }

    const exam = await Exam.findById(examId);
    if (!exam) {
      return res.status(404).json({ success: false, message: "Exam not found" });
    }

    // Find any existing submission for this exam & student
    let submission = await ExamSubmission.findOne({
      exam: examId,
      student: studentId,
    });

    // If no submission exists → create new one with shuffled questionOrder
    if (!submission) {
      // Generate shuffled question order (Fisher-Yates)
      const questionIds = (exam.questions || []).map((q, idx) => String(q._id || q.id || idx));
      const shuffledOrder = shuffleArray(questionIds);

      submission = new ExamSubmission({
        exam: examId,
        student: studentId,
        questionOrder: shuffledOrder,
      });
    } else if (!submission.questionOrder || submission.questionOrder.length === 0) {
      // If existing submission has no questionOrder, generate one now
      const questionIds = (exam.questions || []).map((q, idx) => String(q._id || q.id || idx));
      submission.questionOrder = shuffleArray(questionIds);
    }

    // Always reset for new start/resume
    submission.status = "in_progress";
    submission.startedAt = new Date();
    submission.answers = submission.answers || [];
    submission.violationCount = submission.violationCount || 0;

    await submission.save();

    const populatedSubmission = await ExamSubmission.findById(submission._id)
      .populate("exam")
      .populate("student", "name email");

    res.status(200).json({
      success: true,
      message: "Exam started",
      data: {
        exam,
        submission: populatedSubmission,
      },
    });

  } catch (err) {
    console.error("Start exam error:", err);
    return res.status(500).json({
      success: false,
      message: "Server error",
      error: err.message,
    });
  }
};



// Submit answer to a question
// Submit answer to a question (auto-create submission if missing; enforce attempts)
// NOTE: Changed — DO NOT auto-create a submission here. Require an active attempt.
exports.submitAnswer = async (req, res) => {
  try {
    const { examId, questionId } = req.params;
    const { answer, timeSpent = 0, violationCount = 0, cheatingLogs = [], cheatingDetected = false } = req.body || {};
    const studentId = req.user.id;

    // Load exam first (we need exam metadata)
    const exam = await Exam.findById(examId);
    if (!exam) {
      return res.status(404).json({ success: false, message: 'Exam not found' });
    }

    // Force single attempt for all exams
    const maxAttempts = 1;

    // Try find an active submission for this student+exam
    let submission = await ExamSubmission.findOne({
      exam: examId,
      student: studentId,
      status: { $in: ['in_progress', 'pending'] }
    });

    // If not found, DO NOT auto-create — require student to call startExam
    if (!submission) {
      return res.status(403).json({
        success: false,
        message: 'No active attempt found. Please start the exam first.'
      });
    }

    // Normalize question id string
    const qId = String(questionId);

    // Find question from exam questions by id or fallback by index
    // Improved lookup: check both id and _id, and handle ObjectId vs String comparison
    let question = (exam.questions || []).find(q => {
      const qIdStr = q.id ? String(q.id) : null;
      const qObjIdStr = q._id ? String(q._id) : null;
      return qIdStr === qId || qObjIdStr === qId;
    });

    let resolvedQuestionId = qId;

    // Fallback: try index if qId looks like a number and no question found yet
    if (!question) {
      const idx = parseInt(qId, 10);
      // Only use index if it's a valid index and the ID looks like a small integer (not a timestamp/ObjectId)
      // Timestamps are usually large numbers, so we check if idx < length to be safe, 
      // but strictly speaking, a timestamp could technically match an index if the array is huge (unlikely).
      // Better check: if qId length is small (e.g. < 5 chars) it might be an index.
      if (!isNaN(idx) && idx >= 0 && exam.questions && idx < exam.questions.length && qId.length < 5) {
        question = exam.questions[idx];
        resolvedQuestionId = question.id || (question._id ? String(question._id) : String(idx));
      }
    }

    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    // Find or append answer entry
    let answerEntry = (submission.answers || []).find(a => String(a.questionId) === String(resolvedQuestionId));
    if (!answerEntry) {
      answerEntry = {
        questionId: String(resolvedQuestionId),
        questionType: question.type,
        timeSpentOnQuestion: 0,
        marksMax: question.marks || 1,
      };
      submission.answers.push(answerEntry);
    }

    // Process by question type (keep your existing behavior)
    if (question.type === 'mcq') {
      if (answer.selectedOption === undefined || answer.selectedOption === null) {
        return res.status(400).json({
          success: false,
          message: 'MCQ answer must include selectedOption',
        });
      }

      const selectedIndex = answer.selectedOption;

      if (typeof selectedIndex !== 'number' || selectedIndex < 0 || selectedIndex >= question.options.length) {
        return res.status(400).json({
          success: false,
          message: 'Invalid option index for MCQ',
        });
      }

      answerEntry.selectedOption = selectedIndex;
      const correctOptionIndex = question.options?.findIndex(opt => opt.isCorrect === true);

      if (selectedIndex === correctOptionIndex) {
        answerEntry.isCorrect = true;
        answerEntry.marksObtained = question.marks || 1;
      } else {
        answerEntry.isCorrect = false;
        answerEntry.marksObtained = 0;
      }
    } else if (question.type === 'coding') {
      // Validate coding answer
      if (!answer.code || !answer.language) {
        return res.status(400).json({
          success: false,
          message: 'Coding answer must include code and language',
        });
      }
      answerEntry.code = answer.code;
      answerEntry.language = answer.language || answerEntry.language;
      answerEntry.judge0Status = 'pending';
      answerEntry.answered = true;

      // asynchronously call judge0 (keep your existing helper)
      submitToJudge0(answerEntry, question, submission._id).catch(err => {
        console.error('Judge0 submit error:', err);
      });
    } else if (question.type === 'theory') {
      if (answer === undefined || answer === null) {
        return res.status(400).json({ success: false, message: 'Theory answer must include textAnswer' });
      }
      answerEntry.textAnswer = (answer.textAnswer !== undefined) ? answer.textAnswer : answer;
      answerEntry.answered = true;
    } else {
      return res.status(400).json({ success: false, message: 'Unknown question type' });
    }

    // Update time spent on question and total time
    if (answer.timeSpent) {
      answerEntry.timeSpentOnQuestion = (Number(answerEntry.timeSpentOnQuestion) || 0) + Number(answer.timeSpent || 0);
      submission.timeSpent = (Number(submission.timeSpent) || 0) + Number(answer.timeSpent || 0);
    }

    // Update violation/cheating fields if provided
    if (typeof violationCount !== 'undefined') {
      submission.violationCount = Number(violationCount) || submission.violationCount || 0;
    }
    if (Array.isArray(cheatingLogs) && cheatingLogs.length > 0) {
      submission.cheatingLogs = (submission.cheatingLogs || []).concat(cheatingLogs);
    }
    if (cheatingDetected) {
      submission.cheatingDetected = true;
    }

    // Recompute progress counters
    submission.currentQuestionIndex = submission.currentQuestionIndex || 0;
    submission.questionsVisited = submission.questionsVisited || 0;
    submission.questionsAnswered = (submission.answers || []).filter(a => a.answered).length;
    submission.progressPercentage = calculateProgressPercentage(submission, exam);

    await submission.save();

    // If violations reached threshold, optionally auto-submit (3 or more)
    if (submission.violationCount >= 3 || submission.cheatingDetected === true) {
      try {
        submission.status = 'submitted';
        submission.submittedAt = new Date();
        submission.submissionReason = submission.submissionReason || 'auto-submitted due to violations';
        await submission.save();
        // Optionally kick grading pipeline here
      } catch (autoErr) {
        console.error('Auto-submit on violation error:', autoErr);
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Answer saved',
      data: {
        submissionId: submission._id,
        questionId: resolvedQuestionId,
        marksObtained: answerEntry.marksObtained,
        isCorrect: answerEntry.isCorrect
      }
    });
  } catch (err) {
    console.error('Error in submitAnswer:', err);
    return res.status(500).json({ success: false, message: 'Failed to save answer', error: err.message });
  }
};

// Submit entire exam
// Submit entire exam (student final submit)
// NOTE: Changed — DO NOT auto-create a submission here. Require an active attempt.
exports.submitExam = async (req, res) => {
  try {
    const { examId } = req.params;
    const { submissionReason = '', violationCount = 0, cheatingLogs = [], cheatingDetected = false } = req.body || {};
    const studentId = req.user.id;

    // Find an active submission
    let submission = await ExamSubmission.findOne({
      exam: examId,
      student: studentId,
      status: { $in: ['in_progress', 'pending'] }
    });

    // If not found, DO NOT auto-create — require explicit start
    if (!submission) {
      return res.status(403).json({
        success: false,
        message: 'No active attempt found. Please start the exam before submitting.'
      });
    }

    // Merge incoming violation info
    if (typeof violationCount !== 'undefined') submission.violationCount = Number(violationCount) || submission.violationCount;
    if (Array.isArray(cheatingLogs) && cheatingLogs.length) submission.cheatingLogs = (submission.cheatingLogs || []).concat(cheatingLogs);
    if (cheatingDetected) submission.cheatingDetected = true;
    if (submissionReason) submission.submissionReason = submissionReason;

    // Prevent double submit
    if (['submitted', 'graded', 'evaluated'].includes(submission.status)) {
      return res.status(400).json({ success: false, message: 'This submission is already submitted' });
    }

    // Finalize
    submission.status = 'submitted';
    submission.submittedAt = new Date();

    // basic auto-scoring for MCQs if possible (non-destructive)
    try {
      const exam = await Exam.findById(examId);
      if (exam && Array.isArray(exam.questions) && Array.isArray(submission.answers)) {
        let totalMarks = 0;
        let obtained = 0;
        exam.questions.forEach(q => { totalMarks += (q.marks || 1); });
        submission.answers.forEach(ans => {
          if (ans && ans.questionType === 'mcq') {
            if (typeof ans.isCorrect === 'boolean') {
              obtained += (ans.isCorrect ? (ans.marksObtained || (ans.marksMax || 1)) : 0);
            } else if (ans.selectedOption !== undefined) {
              // fallback: compare against exam question
              const q = exam.questions.find(x => String(x.id || x._id) === String(ans.questionId));
              if (q) {
                const correctIndex = (q.options || []).findIndex(o => o.isCorrect === true);
                if (correctIndex >= 0) {
                  if (String(ans.selectedOption) === String(correctIndex) || String(ans.selectedOption) === String((q.options[correctIndex] || {}).value)) {
                    obtained += (q.marks || 1);
                  }
                }
              }
            }
          }
        });
        submission.totalMarksMax = totalMarks;
        submission.totalMarksObtained = obtained;
        submission.percentageScore = totalMarks > 0 ? Math.round((obtained / totalMarks) * 100) : 0;
        submission.score = obtained;
        submission.percentage = submission.percentageScore;
      }
    } catch (scoreErr) {
      console.warn('Auto-score error during submit:', scoreErr && scoreErr.message);
    }

    await submission.save();

    // Immediately grade the submission (auto-grade MCQs, mark theory/coding as awaiting evaluation)
    try {
      await gradeSubmission(submission._id);
      // Fetch updated submission after grading
      const updatedSubmission = await ExamSubmission.findById(submission._id);
      return res.status(200).json({ success: true, message: 'Exam submitted successfully', data: updatedSubmission });
    } catch (gradeErr) {
      console.error('Error during auto-grading:', gradeErr);
      // Still return submission even if grading fails
      return res.status(200).json({ success: true, message: 'Exam submitted successfully', data: submission });
    }
  } catch (err) {
    console.error('Error in submitExam:', err);
    return res.status(500).json({ success: false, message: 'Failed to submit exam', error: err.message });
  }
};

// Get submission status
exports.getSubmissionStatus = async (req, res) => {
  try {
    const { examId } = req.params;
    const studentId = req.user.id;
    const { cheatingLogs, violationCount, cheatingDetected, submissionReason } = req.body || {};

    // Find the most recent submission for this exam & student (covers old and new attempts)
    const submission = await ExamSubmission.findOne({
      exam: examId,
      student: studentId,
      status: { $in: ['in_progress', 'pending', 'submitted', 'graded', 'evaluated'] }
    })
      .sort({ createdAt: -1 })
      .populate('exam')
      .populate('student', 'name email');

    if (!submission) {
      return res.status(404).json({
        success: false,
        message: 'Submission not found',
      });
    }

    res.status(200).json({
      success: true,
      data: submission,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve submission status',
      error: err.message,
    });
  }
};

// ===== HELPER FUNCTIONS =====

// Helper: compute a naive progress percentage based on answers vs questions
function calculateProgressPercentage(submission, exam) {
  try {
    const totalQ = (exam.questions || []).length || 0;
    const answered = (submission.answers || []).filter(a => a.answered).length;
    if (totalQ === 0) return 0;
    return Math.round((answered / totalQ) * 100);
  } catch (e) {
    return submission.progressPercentage || 0;
  }
}

// Submit coding solution to Judge0
async function submitToJudge0(answerEntry, question, submissionId) {
  try {
    const judge0Url = process.env.JUDGE0_API_URL || 'https://judge0-ce.p.rapidapi.com';
    const judge0ApiKey = process.env.JUDGE0_API_KEY;

    if (!judge0ApiKey) {
      console.error('Judge0 API key not configured');
      answerEntry.judge0Status = 'error: API key missing';
      return;
    }

    const languageMap = {
      javascript: 63,
      python: 71,
      cpp: 54,
      java: 62,
      c: 50,
    };

    const languageId = languageMap[answerEntry.language?.toLowerCase()] || 63;

    if (!answerEntry.code || !answerEntry.code.trim()) {
      console.error('Empty code submitted to Judge0');
      answerEntry.judge0Status = 'error: empty code';
      return;
    }

    // Use first test case input
    const testInput = question.testCases?.[0]?.input || '';

    const response = await axios.post(
      `${judge0Url}/submissions?base64_encoded=false&wait=false`,
      {
        source_code: answerEntry.code,
        language_id: languageId,
        stdin: testInput,
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-RapidAPI-Key': judge0ApiKey,
          'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com',
        },
        timeout: 10000,
      }
    );

    if (!response.data || !response.data.token) {
      throw new Error('Invalid response from Judge0');
    }

    answerEntry.judge0SubmissionId = response.data.token;
    answerEntry.judge0Status = 'pending';

    // Save immediately
    const submission = await ExamSubmission.findById(submissionId);
    if (submission) {
      await submission.save();
    }

    // Poll for result (async, don't wait)
    pollJudge0Result(response.data.token, submissionId, answerEntry.questionId, question).catch(err => {
      console.error('Error in pollJudge0Result:', err);
    });
  } catch (err) {
    console.error('Judge0 submission error:', err);
    answerEntry.judge0Status = `error: ${err.message || 'Unknown error'}`;

    // Try to save error status
    try {
      const submission = await ExamSubmission.findById(submissionId);
      if (submission) {
        const entry = submission.answers.find(a => a.questionId?.toString() === answerEntry.questionId?.toString());
        if (entry) {
          entry.judge0Status = answerEntry.judge0Status;
          await submission.save();
        }
      }
    } catch (saveErr) {
      console.error('Error saving Judge0 error status:', saveErr);
    }
  }
}

// Poll Judge0 for result
async function pollJudge0Result(token, submissionId, questionId, question, attempts = 0) {
  const MAX_ATTEMPTS = 15;
  const POLL_INTERVAL = 1500; // 1.5 seconds

  if (attempts >= MAX_ATTEMPTS) {
    console.log(`Judge0 polling timeout for token: ${token} after ${MAX_ATTEMPTS} attempts`);

    // Mark as timeout
    try {
      const submission = await ExamSubmission.findById(submissionId);
      const answerEntry = submission.answers.find(a => a.questionId?.toString() === questionId?.toString());
      if (answerEntry) {
        answerEntry.judge0Status = 'timeout';
        answerEntry.isCorrect = false;
        answerEntry.marksObtained = 0;
        await submission.save();
        calculateTotalMarks(submission);
      }
    } catch (err) {
      console.error('Error updating timeout status:', err);
    }
    return;
  }

  try {
    const judge0Url = process.env.JUDGE0_API_URL || 'https://judge0-ce.p.rapidapi.com';
    const judge0ApiKey = process.env.JUDGE0_API_KEY;

    if (!judge0ApiKey) {
      console.error('Judge0 API key not configured');
      return;
    }

    const response = await axios.get(
      `${judge0Url}/submissions/${token}?base64_encoded=false`,
      {
        headers: {
          'X-RapidAPI-Key': judge0ApiKey,
          'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com',
        },
        timeout: 5000,
      }
    );

    const result = response.data;

    // Status IDs: 1=In Queue, 2=Processing, 3=Accepted, 4+=Various errors
    if (result.status.id === 1 || result.status.id === 2) {
      // Still processing - poll again
      setTimeout(() => {
        pollJudge0Result(token, submissionId, questionId, question, attempts + 1);
      }, POLL_INTERVAL);
      return;
    }

    // Processing complete - update submission
    const submission = await ExamSubmission.findById(submissionId);
    if (!submission) {
      console.error('Submission not found for Judge0 result update');
      return;
    }

    const answerEntry = submission.answers.find(a =>
      a.questionId?.toString() === questionId?.toString()
    );

    if (!answerEntry) {
      console.error('Answer entry not found for Judge0 result update');
      return;
    }

    // Update status and output
    answerEntry.judge0Status = result.status.description || 'completed';
    answerEntry.judge0Output = result.stdout || result.stderr || '';

    // Grade based on test cases
    if (result.status.id === 3) {
      // Accepted - check all test cases
      const testCases = question.testCases || [];
      let allPassed = true;

      if (testCases.length > 0) {
        // For now, check first test case (can be enhanced to check all)
        const firstTestCase = testCases[0];
        const expectedOutput = (firstTestCase.expectedOutput || '').trim();
        const actualOutput = (result.stdout || '').trim();
        allPassed = actualOutput === expectedOutput;
      }

      if (allPassed) {
        answerEntry.isCorrect = true;
        answerEntry.marksObtained = question.marks || 1;
      } else {
        answerEntry.isCorrect = false;
        answerEntry.marksObtained = 0;
      }
    } else {
      // Compilation error, runtime error, etc.
      answerEntry.isCorrect = false;
      answerEntry.marksObtained = 0;
    }

    await submission.save();
    calculateTotalMarks(submission);
    await applyQualificationAndGrade(submission);
    await submission.save();

    console.log(`Judge0 grading complete for question ${questionId}: ${answerEntry.isCorrect ? 'PASSED' : 'FAILED'}`);
  } catch (err) {
    console.error('Error polling Judge0:', err);

    // Retry on network errors
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT' || err.response?.status >= 500) {
      if (attempts < MAX_ATTEMPTS - 1) {
        setTimeout(() => {
          pollJudge0Result(token, submissionId, questionId, question, attempts + 1);
        }, POLL_INTERVAL);
      }
    }
  }
}

// Grade submission (handle coding + theory)
async function gradeSubmission(submissionId) {
  try {
    const submission = await ExamSubmission.findById(submissionId).populate('exam');
    if (!submission) {
      console.error('Submission not found for grading');
      return;
    }

    // Check if all questions are graded
    const allAnswers = submission.answers || [];
    const theoryAnswers = allAnswers.filter(a => a.questionType === 'theory');
    const codingAnswers = allAnswers.filter(a => a.questionType === 'coding');

    // Check if coding answers are still pending
    const pendingCoding = codingAnswers.some(a =>
      a.judge0Status === 'pending' || !a.judge0Status || a.isCorrect === undefined
    );

    // Theory questions need manual grading
    const hasTheoryPending = theoryAnswers.some(a => a.isCorrect === null || a.isCorrect === undefined);

    if (hasTheoryPending || pendingCoding) {
      submission.awaitingEvaluation = true;
      submission.status = 'submitted';
    } else {
      submission.awaitingEvaluation = false;
      submission.status = 'graded';
      submission.submitted = true;
      submission.evaluated = true;
      submission.gradedAt = new Date();
      submission.evaluatedAt = new Date();
      calculateTotalMarks(submission);
      submission.totalMarks = submission.totalMarksMax;
      submission.score = submission.totalMarksObtained;
      submission.percentage = submission.percentageScore;
      // Apply qualification and grade based on percentage
      await applyQualificationAndGrade(submission);
    }

    await submission.save();
  } catch (err) {
    console.error('Error grading submission:', err);
  }
}

// ✅ Get exam attempts for a student
exports.getExamAttempts = async (req, res) => {
  try {
    const { examId } = req.params;
    const studentId = req.user.id;

    // Count submissions (attempts) for this student on this exam
    const submissions = await ExamSubmission.find({
      exam: examId,
      student: studentId,
    }).select('attemptNumber status qualified percentageScore createdAt');

    const completedAttempts = submissions.filter(s =>
      ['submitted', 'graded', 'evaluated'].includes(s.status)
    );

    const attemptsUsed = completedAttempts.length;

    // Determine max attempts based on exam type
    // Force single attempt for all exams
    const maxAttempts = 1;
    const attemptsRemaining = Math.max(0, maxAttempts - attemptsUsed);

    // Check if student passed any attempt
    const qualified = completedAttempts.some(s => s.qualified === true);

    res.status(200).json({
      success: true,
      data: {
        attemptsUsed,
        attemptsRemaining,
        maxAttempts,
        qualified,
        submissions: submissions.map(s => ({
          attemptNumber: s.attemptNumber,
          status: s.status,
          qualified: s.qualified,
          percentage: s.percentageScore,
          attemptedAt: s.createdAt,
        })),
      },
      message: 'Exam attempts retrieved successfully',
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: 'Failed to get exam attempts',
      error: err.message,
    });
  }
};

// === REPLACED saveAnswer/answer handler ===
exports.saveAnswer = async (req, res) => {
  try {
    const { examId, questionId } = req.params;
    const { answer, timeSpent = 0 } = req.body || {};
    const studentId = req.user.id;

    // Try find an active submission
    let submission = await ExamSubmission.findOne({ exam: examId, student: studentId, status: { $in: ['in_progress', 'pending'] } });

    // If no active submission, require explicit start
    if (!submission) {
      return res.status(403).json({
        success: false,
        message: "Exam attempt not started. Please start exam first."
      });
    }

    // Ensure answers is array
    if (!Array.isArray(submission.answers)) submission.answers = [];

    // Upsert the answer for the questionId
    const existingIndex = submission.answers.findIndex(a => String(a.questionId) === String(questionId));
    const answerPayload = {
      questionId,
      answer,
      answeredAt: new Date(),
      timeSpent: Number(timeSpent) || 0
    };

    if (existingIndex >= 0) {
      submission.answers[existingIndex] = { ...submission.answers[existingIndex], ...answerPayload };
    } else {
      submission.answers.push(answerPayload);
    }

    // update timeSpent cumulatively
    submission.timeSpent = (Number(submission.timeSpent) || 0) + (Number(timeSpent) || 0);

    await submission.save();

    return res.status(200).json({
      success: true,
      message: 'Answer saved',
      data: submission
    });
  } catch (err) {
    console.error('Error saving answer:', err);
    return res.status(500).json({ success: false, message: 'Failed to save answer', error: err.message });
  }
};

module.exports = exports;
