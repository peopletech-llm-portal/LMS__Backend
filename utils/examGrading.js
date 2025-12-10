const Exam = require('../models/Exam');

function calculateTotalMarks(submission) {
  if (!submission) return;

  let totalObtained = 0;
  let totalMax = 0;

  (submission.answers || []).forEach((answer) => {
    if (answer.marksMax) {
      totalMax += answer.marksMax;
    }
    if (answer.marksObtained !== undefined && answer.marksObtained !== null) {
      totalObtained += answer.marksObtained;
    }
  });

  submission.totalMarksObtained = totalObtained;
  submission.totalMarksMax = totalMax;
  submission.percentageScore = totalMax > 0
    ? Math.round((totalObtained / totalMax) * 100 * 100) / 100  // Multiply by 100 for %, then by 100 and divide by 100 for rounding to 2 decimals
    : 0;

  // Also set the percentage field for backward compatibility
  submission.percentage = submission.percentageScore;
}

async function applyQualificationAndGrade(submission) {
  if (!submission) return;

  try {
    console.log(`\n[GRADING] Processing submission ${submission._id}`);
    console.log(`[GRADING] Exam ID: ${submission.exam}`);

    const exam = await Exam.findById(submission.exam);

    if (exam) {
      console.log(`[GRADING] Exam found: "${exam.title}"`);
      console.log(`[GRADING] Exam thresholds: qualification=${exam.qualificationPercentage}, excellent=${exam.excellentMin}, good=${exam.goodMin}`);
    } else {
      console.log(`[GRADING] ⚠️  Exam NOT found, using defaults`);
    }

    // Use exam thresholds if available, otherwise use defaults
    const qualificationCutoff = exam?.qualificationPercentage ?? 65;
    const excellentMin = exam?.excellentMin ?? 90;
    const goodMin = exam?.goodMin ?? 80;

    console.log(`[GRADING] Using thresholds: qualification=${qualificationCutoff}, excellent=${excellentMin}, good=${goodMin}`);

    // If there are no marks (exam not graded or has 0 questions), mark as not qualified and poor grade
    if (!submission.totalMarksMax || submission.totalMarksMax === 0) {
      console.log(`[GRADING] No marks (totalMarksMax=${submission.totalMarksMax}), setting Poor/Not Qualified`);
      submission.qualified = false;
      submission.grade = 'Poor';
      submission.percentageScore = 0;
      submission.percentage = 0;
      return;
    }

    const percent = submission.percentageScore || 0;
    const qualified = percent >= qualificationCutoff;

    console.log(`[GRADING] Percentage: ${percent}%, Qualified: ${qualified} (cutoff: ${qualificationCutoff}%)`);

    let grade = 'Poor';
    if (qualified) {
      if (percent >= excellentMin) grade = 'Excellent';
      else if (percent >= goodMin) grade = 'Good';
      else grade = 'Average';
    }

    console.log(`[GRADING] Final grade: ${grade}`);

    submission.qualified = qualified;
    submission.grade = grade;

    console.log(`[GRADING] ✅ Grading complete: ${grade}, ${qualified ? 'Qualified' : 'Not Qualified'}\n`);
  } catch (error) {
    console.error('[GRADING] Error:', error.message);
  }
}

module.exports = {
  calculateTotalMarks,
  applyQualificationAndGrade,
};
