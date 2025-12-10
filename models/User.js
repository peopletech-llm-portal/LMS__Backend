const mongoose = require('mongoose');

const enrolledCourseSchema = new mongoose.Schema({
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course' },
  progress: { type: Number, default: 0 },
  completedWeeks: [{ type: Number }],
  // Tracks which completed week numbers have had their points claimed
  completedWeeksPointsClaimed: [{ type: Number }],

  // NEW: store watched videos for this enrolled course
  // videoGridFSId can be a GridFS ObjectId string or any unique video identifier you use
  watchedVideos: [{
    videoGridFSId: { type: String },
    watchedAt: { type: Date, default: Date.now }
  }],

  // NEW: one-time allowances for rewatching specific videos
  // When a trainer/admin approves a rewatch request, we push the videoId here.
  // After the student uses the allowance (watches again), remove it.
  rewatchAllowances: [{ type: String }]
}, { _id: false });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  employeeId: {
    type: String,
    unique: true,
    sparse: true,
    uppercase: true,
    trim: true,
    // ✅ No validation - accepts any format
  },
  // ❌ REMOVED: designation
  // ❌ REMOVED: yearsOfExperience
  passwordHash: { type: String, required: true },
  // Fields used for password reset flow
  resetPasswordToken: { type: String },
  resetPasswordExpires: { type: Date },
  role: {
    type: String,
    enum: ['Admin', 'Trainer', 'Student'],
    default: 'Student',
  },
  batch: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch' },
  rewardPoints: { type: Number, default: 0 },
  isBlocked: { type: Boolean, default: false },
  enrolledCourses: [enrolledCourseSchema],
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
