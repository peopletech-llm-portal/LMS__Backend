const Exam = require('../models/Exam');
const ExamSubmission = require('../models/ExamSubmission');

const ATTEMPTED_STATUSES = new Set(['submitted', 'graded']);

const getCandidateStatus = (status) => {
  switch (status) {
    case 'submitted':
    case 'graded':
      return 'submitted';
    case 'evaluated':
      return 'evaluated';
    case 'in_progress':
      return 'in_progress';
    default:
      return 'pending';
  }
};

const computePercentage = (submission) => {
  if (typeof submission.percentageScore === 'number' && !Number.isNaN(submission.percentageScore)) {
    return Number(submission.percentageScore.toFixed(2));
  }

  if (submission.totalMarksMax) {
    const percentage = (submission.totalMarksObtained / submission.totalMarksMax) * 100;
    return Number(Number.isFinite(percentage) ? percentage.toFixed(2) : 0);
  }

  return null;
};

const determineGrade = (percentage, { excellentMin, goodMin, averageMin, qualificationPercentage }) => {
  if (percentage === null || percentage === undefined) {
    return null;
  }

  if (percentage >= excellentMin) return 'Excellent';
  if (percentage >= goodMin) return 'Good';
  if (percentage >= averageMin) return 'Average';
  if (percentage >= qualificationPercentage) return 'Average';
  return 'Poor';
};

const buildCandidateRecord = (submission, thresholds) => {
  const attempted = ATTEMPTED_STATUSES.has(submission.status);
  const percentage = attempted ? computePercentage(submission) : null;
  const grade = attempted ? determineGrade(percentage, thresholds) : null;
  const qualified = attempted ? percentage >= thresholds.qualificationPercentage : false;
  const timeTakenSeconds = submission.timeSpent
    ? Math.max(0, submission.timeSpent)
    : (submission.startedAt && submission.submittedAt
        ? Math.max(0, Math.round((submission.submittedAt - submission.startedAt) / 1000))
        : null);

  const student = submission.student || {};
  const name = student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim() || 'Unknown Candidate';

  return {
    userId: student._id || null,
    name,
    email: student.email || '',
    status: getCandidateStatus(submission.status),
    joinedAt: submission.createdAt || null,
    submittedAt: submission.submittedAt || null,
    timeTaken: timeTakenSeconds,
    percentage,
    grade,
    qualified,
    cheatingDetected: submission.cheatingDetected || false,
    submissionId: submission._id,
  };
};

exports.getExamAnalytics = async (req, res) => {
  try {
    const { examId } = req.params;

    if (!examId) {
      return res.status(400).json({
        success: false,
        message: 'Exam ID is required',
      });
    }

    const exam = await Exam.findById(examId)
      .select('title duration qualificationPercentage excellentMin goodMin averageMin questions assignedTo')
      .lean();

    if (!exam) {
      return res.status(404).json({
        success: false,
        message: 'Exam not found',
      });
    }

    const submissions = await ExamSubmission.find({ exam: examId })
      .populate({ path: 'student', select: 'name email role' })
      .lean();

    const assignedCount = submissions.length;
    const thresholds = {
      qualificationPercentage: exam.qualificationPercentage ?? 65,
      excellentMin: exam.excellentMin ?? 90,
      goodMin: exam.goodMin ?? 80,
      averageMin: exam.averageMin ?? 65,
    };

    const candidates = submissions
      .map((submission) => buildCandidateRecord(submission, thresholds))
      .sort((a, b) => a.name.localeCompare(b.name));

    const attemptedCandidates = candidates.filter((candidate) =>
      ['submitted', 'evaluated'].includes(candidate.status)
    );
    const attemptedCount = attemptedCandidates.length;
    const qualifiedCandidates = attemptedCandidates.filter((candidate) => candidate.qualified);
    const qualifiedCount = qualifiedCandidates.length;

    const passFail = {
      qualified: qualifiedCount,
      notQualified: attemptedCount - qualifiedCount,
    };

    const gradeDistribution = { excellent: 0, good: 0, average: 0, poor: 0 };
    attemptedCandidates.forEach((candidate) => {
      switch (candidate.grade) {
        case 'Excellent':
          gradeDistribution.excellent += 1;
          break;
        case 'Good':
          gradeDistribution.good += 1;
          break;
        case 'Average':
          gradeDistribution.average += 1;
          break;
        case 'Poor':
        default:
          gradeDistribution.poor += 1;
      }
    });

    const percentageQualified = attemptedCount > 0
      ? Number(((qualifiedCount / attemptedCount) * 100).toFixed(1))
      : 0;

    return res.status(200).json({
      success: true,
      data: {
        exam,
        assignedCount,
        attemptedCount,
        qualifiedCount,
        percentageQualified,
        passFail,
        gradeDistribution,
        candidates,
      },
    });
  } catch (error) {
    console.error('Error generating exam analytics:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate exam analytics',
      error: error.message,
    });
  }
};
