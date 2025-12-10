/**
 * Recalculate grades for all existing exam submissions
 * This will re-evaluate all submissions with the new grading logic
 */

const mongoose = require('mongoose');
require('dotenv').config();

const ExamSubmission = require('./models/ExamSubmission');
const { calculateTotalMarks, applyQualificationAndGrade } = require('./utils/examGrading');

async function recalculateAllGrades() {
    try {
        // Connect to MongoDB
        await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/peopletech-lms');
        console.log('✅ Connected to MongoDB');

        // Get all submissions
        const submissions = await ExamSubmission.find({});
        console.log(`📊 Found ${submissions.length} submissions to recalculate`);

        let updated = 0;
        for (const submission of submissions) {
            const oldGrade = submission.grade;
            const oldQualified = submission.qualified;
            const oldPercentage = submission.percentageScore;

            // Recalculate marks
            calculateTotalMarks(submission);

            // Recalculate grade and qualification
            await applyQualificationAndGrade(submission);

            console.log(`Submission ${submission._id}:`);
            console.log(`  Marks: ${submission.totalMarksObtained}/${submission.totalMarksMax}`);
            console.log(`  Percentage: ${oldPercentage}% → ${submission.percentageScore}%`);
            console.log(`  Grade: ${oldGrade} → ${submission.grade}`);
            console.log(`  Qualified: ${oldQualified} → ${submission.qualified}`);

            // Save if changed
            if (submission.grade !== oldGrade || submission.qualified !== oldQualified) {
                await submission.save();
                console.log(`✅ UPDATED!`);
                updated++;
            } else {
                console.log(`⏭️  No change needed`);
            }
            console.log('');
        }

        console.log(`\n🎉 Recalculation complete! Updated ${updated} out of ${submissions.length} submissions`);

        await mongoose.connection.close();
        console.log('✅ Database connection closed');
        process.exit(0);
    } catch (error) {
        console.error('❌ Error:', error);
        process.exit(1);
    }
}

recalculateAllGrades();
