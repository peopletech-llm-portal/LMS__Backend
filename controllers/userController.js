const User = require('../models/User');
const ExamResult = require('../models/ExamResult');
const Course = require('../models/Course');
const bcrypt = require('bcryptjs');
const XLSX = require('xlsx');
const Batch = require('../models/Batch');

// Get info about current user
exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-passwordHash');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    res.json(user);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get all users
exports.getAllUsers = async (req, res) => {
  try {
    const users = await User.find().select('-passwordHash');
    res.json(users);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// // Admin: get user by id
// exports.getUserById = async (req, res) => {
//   try {
//     const user = await User.findById(req.params.id)
//       .select('-passwordHash')
//       .populate('batch', 'name') // For students who have batch field
//       .lean();

//     if (!user) {
//       return res.status(404).json({ message: 'User not found' });
//     }

//     // If user is a trainer, find batches where they are assigned as trainer
//     if (user.role === 'Trainer') {
//       const trainerBatches = await Batch.find({ trainer: user._id })
//         .select('name')
//         .lean();

//       // Format batch names as comma-separated string
//       if (trainerBatches && trainerBatches.length > 0) {
//         user.batch = trainerBatches.map(b => b.name).join(', ');
//       } else {
//         user.batch = 'Not Assigned';
//       }
//     } else if (user.batch && user.batch.name) {
//       // For students, show the batch name
//       user.batch = user.batch.name;
//     } else {
//       user.batch = 'Not Assigned';
//     }

//     res.json({ user }); // Wrap in object with user property
//   } catch (err) {
//     console.error('Error in getUserById:', err);
//     res.status(500).json({ message: 'Server error' });
//   }
// };



// Admin/self: update user
exports.updateUser = async (req, res) => {
  try {
    const { name, email, batch, rewardPoints, role } = req.body;
    let update = {};
    if (req.user.role === 'Admin') {
      if (name) update.name = name;
      if (email) update.email = email;
      if (batch !== undefined) update.batch = batch;
      if (rewardPoints !== undefined) update.rewardPoints = rewardPoints;
      if (role) update.role = role;
    } else {
      if (name) update.name = name;
      if (email) update.email = email;
    }
    const user = await User.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true }).select('-passwordHash');
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: delete user
exports.deleteUser = async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get all trainers
exports.getAllTrainers = async (req, res) => {
  try {
    const trainers = await User.find({ role: 'Trainer' }).select('-passwordHash');
    res.json(trainers);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get all students
exports.getAllStudents = async (req, res) => {
  try {
    const students = await User.find({ role: 'Student' }).select('-passwordHash');
    res.json(students);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Student: User dashboard
exports.getUserDashboard = async (req, res) => {
  try {
    // Populate enrolled courses with weeks so we can compute modules with videos
    const user = await User.findById(req.user.id)
      .populate('enrolledCourses.courseId', 'title weeks')
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const exams = await ExamResult.find({ user: user._id })
      .sort({ date: -1 })
      .populate('course', 'title')
      .lean();

    const enrolledCourses = Array.isArray(user.enrolledCourses) ? user.enrolledCourses : [];

    const dashboardCourses = enrolledCourses.map(ec => {
      const course = ec.courseId || {};

      // Count total modules/days that contain a video (either videoUrl or videoGridFSId)
      let totalModules = 0;
      if (course.weeks && Array.isArray(course.weeks)) {
        for (const wk of course.weeks) {
          if (wk.days && Array.isArray(wk.days)) {
            for (const d of wk.days) {
              if (d && (d.videoUrl || d.videoGridFSId)) totalModules++;
            }
          }
        }
      }

      const watchedCount = typeof ec.progress === 'number' ? ec.progress : 0; // progress increments when a day is acknowledged
      const percentCompleted = totalModules > 0 ? Math.min(100, Math.round((watchedCount / totalModules) * 100)) : 0;

      return {
        courseId: course._id,
        title: course.title,
        watchedCount,
        totalModules,
        percentCompleted,
        completedWeeks: ec.completedWeeks,
        // expose which completed weeks have had points claimed so UI can render buttons
        completedWeeksPointsClaimed: ec.completedWeeksPointsClaimed || [],
      };
    });

    res.json({
      exams,
      courses: dashboardCourses,
      rewardPoints: user.rewardPoints || 0,
    });
  } catch (err) {
    console.error('getUserDashboard error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get full user details for dashboard
exports.getAdminUserDetail = async (req, res) => {
  try {
    const user = await User.findById(req.params.id).populate('enrolledCourses.courseId', 'title weeks');
    const exams = await ExamResult.find({ user: user._id }).populate('course', 'title');
    const courseStats = user.enrolledCourses.map(ec => {
      if (!ec.courseId) return null;
      const totalWeeks = ec.courseId.weeks.length;
      const completedWeeks = ec.completedWeeks ? ec.completedWeeks.length : 0;
      const pct = totalWeeks ? Math.round((completedWeeks / totalWeeks) * 100) : 0;
      return {
        courseId: ec.courseId._id,
        title: ec.courseId.title,
        percentCompleted: pct,
        completedWeeks: ec.completedWeeks,
        progress: ec.progress,
      };
    }).filter(Boolean);
    res.json({
      user: { _id: user._id, name: user.name, email: user.email, role: user.role, rewardPoints: user.rewardPoints },
      courseStats,
      exams,
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Bulk create users
exports.bulkCreateUsers = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No Excel file uploaded' });
    }
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(worksheet);
    if (!data || data.length === 0) {
      return res.status(400).json({ message: 'Excel file is empty' });
    }
    const results = { success: [], failed: [] };
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      const rowNum = i + 2;
      try {
        const name = row.name || row.Name || row.NAME;
        const email = row.email || row.Email || row.EMAIL;
        const password = row.password || row.Password || row.PASSWORD;
        const role = row.role || row.Role || row.ROLE;
        if (!name || !email || !password || !role) {
          results.failed.push({ row: rowNum, data: row, reason: 'Missing required fields' });
          continue;
        }
        if (!['Student', 'Trainer', 'Admin'].includes(role)) {
          results.failed.push({ row: rowNum, data: row, reason: `Invalid role: ${role}` });
          continue;
        }
        const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
        if (existingUser) {
          results.failed.push({ row: rowNum, data: row, reason: `Email already exists` });
          continue;
        }
        const salt = await bcrypt.genSalt(10);
        const passwordHash = await bcrypt.hash(password.toString(), salt);
        const newUser = await User.create({
          name: name.trim(),
          email: email.toLowerCase().trim(),
          passwordHash,
          role,
          batch: null,
          rewardPoints: 0,
          enrolledCourses: []
        });
        results.success.push({ row: rowNum, name: newUser.name, email: newUser.email, role: newUser.role, id: newUser._id });
      } catch (error) {
        results.failed.push({ row: rowNum, data: row, reason: error.message });
      }
    }
    res.json({ message: 'Bulk upload completed', total: data.length, successCount: results.success.length, failedCount: results.failed.length, results });
  } catch (err) {
    console.error('Bulk upload error:', err);
    res.status(500).json({ message: 'Server error during bulk upload' });
  }
};

// Create single user
exports.createSingleUser = async (req, res) => {
  try {
    // ❌ REMOVE designation and yearsOfExperience from destructuring
    const { name, email, password, role, batch, adminPasskey, employeeId } = req.body;

    // Validation
    if (!name || !email || !password || !role) {
      return res.status(400).json({ message: 'Please provide all required fields' });
    }

    const validRoles = ['Admin', 'Trainer', 'Student'];
    if (!validRoles.includes(role)) {
      return res.status(400).json({ message: 'Invalid role. Must be Student, Trainer, or Admin' });
    }

    // Admin passkey validation
    if (role === 'Admin') {
      if (!adminPasskey) {
        return res.status(403).json({ message: 'Admin passkey is required' });
      }
      if (adminPasskey !== process.env.ADMIN_SECRET_KEY) {
        return res.status(403).json({ message: 'Invalid admin passkey' });
      }
    }

    // Check for duplicate email
    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      return res.status(400).json({ message: 'User with this email already exists' });
    }

    // Check for duplicate employeeId if provided
    if (employeeId && String(employeeId).trim()) {
      const existingEmployee = await User.findOne({
        employeeId: String(employeeId).toUpperCase().trim()
      });
      if (existingEmployee) {
        return res.status(400).json({ message: 'Employee ID already exists' });
      }
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    // ✅ Create user WITHOUT designation and yearsOfExperience
    const user = await User.create({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      passwordHash,
      role,
      batch,
      ...(employeeId && String(employeeId).trim() && {
        employeeId: String(employeeId).toUpperCase().trim()
      }),
      // ❌ REMOVED: designation and yearsOfExperience
      rewardPoints: 0,
      enrolledCourses: []
    });

    // Remove password hash from response
    const userResponse = user.toObject();
    delete userResponse.passwordHash;

    res.status(201).json(userResponse);
  } catch (err) {
    console.error('createSingleUser error:', err);
    if (err.code === 11000) {
      const dupField = err.message.includes('employeeId') ? 'Employee ID' : 'Email';
      return res.status(400).json({ message: `${dupField} already exists` });
    }
    if (err.name === 'ValidationError') {
      return res.status(400).json({ message: err.message });
    }
    res.status(500).json({ message: 'Server error' });
  }
};


// Get unassigned students
exports.getUnassignedStudents = async (req, res) => {
  try {
    const students = await User.find({
      role: 'Student',
      batch: null // Changed from batchId
    }).select('-passwordHash');
    res.json(students);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Assign student to batch
exports.assignStudentToBatch = async (req, res) => {
  try {
    const { batch } = req.body;

    // Validate that the batch exists
    const batchDoc = await Batch.findById(batch);
    if (!batchDoc) {
      return res.status(404).json({ message: 'Batch not found' });
    }

    // First update the user's batch field
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { batch },
      { new: true }
    ).select('-passwordHash');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (user.role !== 'Student') {
      return res.status(400).json({ message: 'Only students can be assigned to batches' });
    }

    // Update batch's users array
    await Batch.findByIdAndUpdate(
      batch,
      { $addToSet: { users: user._id } }
    );

    // Return full response with batch details
    res.json({
      student: user,
      batch: batchDoc,
      message: 'Student assigned to batch successfully'
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: recompute a user's enrollment progress for a specific course
exports.recomputeEnrollmentProgress = async (req, res) => {
  try {
    const { userId, courseId } = req.params;
    if (!userId || !courseId) return res.status(400).json({ message: 'Missing params' });

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const course = await Course.findById(courseId).lean();
    if (!course) return res.status(404).json({ message: 'Course not found' });

    const enrollment = (user.enrolledCourses || []).find(ec => {
      if (!ec || !ec.courseId) return false;
      const ecId = ec.courseId._id ? String(ec.courseId._id) : String(ec.courseId);
      return ecId === String(courseId);
    });

    if (!enrollment) return res.status(404).json({ message: 'User not enrolled in this course' });

    // Count total days that contain a video in the course
    let totalVideoDays = 0;
    if (Array.isArray(course.weeks)) {
      for (const wk of course.weeks) {
        if (Array.isArray(wk.days)) {
          for (const d of wk.days) {
            if (d && (d.videoUrl || d.videoGridFSId)) totalVideoDays++;
          }
        }
      }
    }

    // Compute watchedCount from enrollment.completedDays when available
    let watchedCount = 0;
    const completedDays = Array.isArray(enrollment.completedDays) ? enrollment.completedDays : [];
    if (completedDays.length > 0 && Array.isArray(course.weeks)) {
      for (const cd of completedDays) {
        const wk = course.weeks.find(w => w.weekNumber === Number(cd.weekNumber));
        if (wk && Array.isArray(wk.days)) {
          const day = wk.days.find(dd => dd.dayNumber === Number(cd.dayNumber));
          if (day && (day.videoUrl || day.videoGridFSId)) watchedCount++;
        }
      }
    } else {
      watchedCount = typeof enrollment.progress === 'number' ? enrollment.progress : 0;
    }

    // Recompute completedWeeks: weeks where all video days are completed
    const completedWeeks = [];
    if (Array.isArray(course.weeks)) {
      for (const wk of course.weeks) {
        const videoDays = (Array.isArray(wk.days) ? wk.days.filter(d => d && (d.videoUrl || d.videoGridFSId)) : []);
        if (videoDays.length === 0) continue; // no video days -> don't count as completed
        const allDone = videoDays.every(vd => completedDays.some(cd => Number(cd.weekNumber) === Number(wk.weekNumber) && Number(cd.dayNumber) === Number(vd.dayNumber)));
        if (allDone) completedWeeks.push(Number(wk.weekNumber));
      }
    }

    // Persist results on user's enrollment entry
    enrollment.progress = watchedCount;
    enrollment.completedWeeks = completedWeeks;

    await user.save();

    const percent = totalVideoDays > 0 ? Math.min(100, Math.round((watchedCount / totalVideoDays) * 100)) : 0;

    res.json({ message: 'Recomputed progress', progress: watchedCount, totalVideoDays, percent, completedWeeks });
  } catch (err) {
    console.error('recomputeEnrollmentProgress error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};


//   try {
//     const user = await User.findById(req.params.id)
//       .select('-passwordHash')
//       .populate('batch', 'name');  // Also populate batch name

//     if (!user) {
//       return res.status(404).json({ message: 'User not found' });
//     }

//     res.json({ user });  // ← FIXED: Wrap in object with user property
//   } catch (err) {
//     console.error('Error in getUserById:', err);
//     res.status(500).json({ message: 'Server error' });
//   }
// };
// Admin: get user by id
exports.getUserById = async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .select('-passwordHash')
      .populate('batch', 'name')
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // If user is a trainer, find batches where they are assigned as trainer
    if (user.role === 'Trainer') {
      const trainerBatches = await Batch.find({ trainer: user._id })
        .select('name')
        .lean();

      // Format batch names as comma-separated string
      if (trainerBatches && trainerBatches.length > 0) {
        user.batch = trainerBatches.map(b => b.name).join(', ');
      } else {
        user.batch = 'Not Assigned';
      }
    } else if (user.batch && user.batch.name) {
      // For students, show the batch name
      user.batch = user.batch.name;
    } else {
      user.batch = 'Not Assigned';
    }

    res.json({ user });
  } catch (err) {
    console.error('Error in getUserById:', err);
    res.status(500).json({ message: 'Server error' });
  }
};



// Admin/self: update user
exports.updateUser = async (req, res) => {
  try {
    const { name, email, batch, rewardPoints, role } = req.body;
    let update = {};
    if (req.user.role === 'Admin') {
      if (name) update.name = name;
      if (email) update.email = email;
      if (batch !== undefined) update.batch = batch;
      if (rewardPoints !== undefined) update.rewardPoints = rewardPoints;
      if (role) update.role = role;
    } else {
      if (name) update.name = name;
      if (email) update.email = email;
    }
    const user = await User.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true }).select('-passwordHash');
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: delete user
exports.deleteUser = async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get all trainers
exports.getAllTrainers = async (req, res) => {
  try {
    const trainers = await User.find({ role: 'Trainer' }).select('-passwordHash');
    res.json(trainers);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get all students
exports.getAllStudents = async (req, res) => {
  try {
    const students = await User.find({ role: 'Student' }).select('-passwordHash');
    res.json(students);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get full user details for dashboard
exports.getAdminUserDetail = async (req, res) => {
  try {
    const user = await User.findById(req.params.id).populate('enrolledCourses.courseId', 'title weeks');
    const exams = await ExamResult.find({ user: user._id }).populate('course', 'title');
    const courseStats = user.enrolledCourses.map(ec => {
      if (!ec.courseId) return null;
      const totalWeeks = ec.courseId.weeks.length;
      const completedWeeks = ec.completedWeeks ? ec.completedWeeks.length : 0;
      const pct = totalWeeks ? Math.round((completedWeeks / totalWeeks) * 100) : 0;
      return {
        courseId: ec.courseId._id,
        title: ec.courseId.title,
        percentCompleted: pct,
        completedWeeks: ec.completedWeeks,
        progress: ec.progress,
      };
    }).filter(Boolean);
    res.json({
      user: { _id: user._id, name: user.name, email: user.email, role: user.role, rewardPoints: user.rewardPoints },
      courseStats,
      exams,
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Bulk create users
exports.bulkCreateUsers = async (req, res) => {
  try {
    console.log('Bulk upload request received');
    console.log('File info:', req.file ? { name: req.file.originalname, size: req.file.size } : 'No file');

    if (!req.file) {
      return res.status(400).json({ message: 'No Excel file uploaded' });
    }

    // ✅ Read the Excel file properly
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });

    // ✅ Check if workbook has sheets
    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
      return res.status(400).json({ message: 'Excel file has no sheets' });
    }

    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];

    // ✅ Check if worksheet exists
    if (!worksheet) {
      return res.status(400).json({ message: 'Failed to read worksheet' });
    }

    // ✅ Convert to JSON with proper options
    const data = XLSX.utils.sheet_to_json(worksheet, {
      raw: false, // Keep values as strings
      defval: '' // Default value for empty cells
    });

    console.log('Parsed rows:', data.length);
    console.log('Sample data:', data[0]);

    if (!data || data.length === 0) {
      return res.status(400).json({ message: 'Excel file is empty or has no valid data' });
    }

    const results = { success: [], failed: [] };

    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      const rowNum = i + 2; // Excel rows start at 2 (1 is header)

      try {
        // ✅ Extract fields (case-insensitive)
        const name = row.name || row.Name || row.NAME;
        const email = row.email || row.Email || row.EMAIL;
        const password = row.password || row.Password || row.PASSWORD;
        const employeeId = row.employeeId || row.EmployeeId || row.EMPLOYEEID || row.employee_id || row['Employee ID'];

        console.log(`Row ${rowNum}:`, { name, email, employeeId: employeeId || 'N/A' });

        // Validate required fields
        if (!name || !email || !password) {
          results.failed.push({
            row: rowNum,
            data: { name, email, employeeId },
            reason: 'Missing required fields (name, email, password)'
          });
          continue;
        }

        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
          results.failed.push({
            row: rowNum,
            data: { name, email, employeeId },
            reason: `Invalid email format: ${email}`
          });
          continue;
        }

        // Check duplicate email
        const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
        if (existingUser) {
          results.failed.push({
            row: rowNum,
            data: { name, email, employeeId },
            reason: `Email already exists: ${email}`
          });
          continue;
        }

        // Check duplicate employeeId if provided
        if (employeeId && String(employeeId).trim()) {
          const existingEmployee = await User.findOne({
            employeeId: String(employeeId).toUpperCase().trim()
          });
          if (existingEmployee) {
            results.failed.push({
              row: rowNum,
              data: { name, email, employeeId },
              reason: `Employee ID already exists: ${employeeId}`
            });
            continue;
          }
        }

        // Hash password
        const salt = await bcrypt.genSalt(10);
        const passwordHash = await bcrypt.hash(String(password), salt);

        // Create user object
        const createData = {
          name: String(name).trim(),
          email: String(email).toLowerCase().trim(),
          passwordHash,
          role: 'Student',
          batch: null,
          rewardPoints: 0,
          enrolledCourses: [],
        };

        // Add employeeId only if provided and not empty
        if (employeeId && String(employeeId).trim()) {
          createData.employeeId = String(employeeId).toUpperCase().trim();
        }

        const newUser = await User.create(createData);

        console.log(`✅ Created user: ${newUser.email}`);

        results.success.push({
          row: rowNum,
          name: newUser.name,
          email: newUser.email,
          role: newUser.role,
          employeeId: newUser.employeeId || 'Not provided',
          id: newUser._id
        });

      } catch (error) {
        console.error(`❌ Error processing row ${rowNum}:`, error.message);
        results.failed.push({
          row: rowNum,
          data: row,
          reason: error.message
        });
      }
    }

    console.log('✅ Bulk upload completed');
    console.log('Success:', results.success.length);
    console.log('Failed:', results.failed.length);

    res.json({
      message: 'Bulk student upload completed',
      total: data.length,
      successCount: results.success.length,
      failedCount: results.failed.length,
      results
    });

  } catch (err) {
    console.error('❌ Bulk upload error:', err);
    console.error('Error stack:', err.stack);
    res.status(500).json({
      message: 'Server error during bulk upload',
      error: err.message,
      details: 'Check server console for more information'
    });
  }
};




// Create single user
exports.createSingleUser = async (req, res) => {
  try {
    // Destructure all fields including employeeId
    const { name, email, password, role, batch, adminPasskey, employeeId, designation, yearsOfExperience } = req.body;

    if (!name || !email || !password || !role) {
      return res.status(400).json({ message: 'Please provide all required fields' });
    }

    const validRoles = ['Student', 'Trainer', 'Admin'];
    if (!validRoles.includes(role)) {
      return res.status(400).json({ message: 'Invalid role. Must be Student, Trainer, or Admin' });
    }

    // ✅ Admin Passkey Validation
    if (role === 'Admin') {
      if (!adminPasskey) {
        return res.status(403).json({ message: 'Admin passkey is required' });
      }
      if (adminPasskey !== process.env.ADMIN_SECRET_KEY) {
        return res.status(403).json({ message: 'Invalid admin passkey' });
      }
    }

    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      return res.status(400).json({ message: 'User with this email already exists' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const user = await User.create({
      name,
      email: email.toLowerCase().trim(),
      passwordHash,
      role,
      batch,
      ...(employeeId && { employeeId }),
      ...(designation && { designation }),
      ...(yearsOfExperience && { yearsOfExperience })
    });

    res.status(201).json(user);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};


// Get unassigned students
exports.getUnassignedStudents = async (req, res) => {
  try {
    const students = await User.find({
      role: 'Student',
      batch: null // Changed from batchId
    }).select('-passwordHash');
    res.json(students);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Assign student to batch
exports.assignStudentToBatch = async (req, res) => {
  try {
    const { batch } = req.body;

    // Validate that the batch exists
    const batchDoc = await Batch.findById(batch);
    if (!batchDoc) {
      return res.status(404).json({ message: 'Batch not found' });
    }

    // First update the user's batch field
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { batch },
      { new: true }
    ).select('-passwordHash');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (user.role !== 'Student') {
      return res.status(400).json({ message: 'Only students can be assigned to batches' });
    }

    // Update batch's users array
    await Batch.findByIdAndUpdate(
      batch,
      { $addToSet: { users: user._id } }
    );

    // Return full response with batch details
    res.json({
      student: user,
      batch: batchDoc,
      message: 'Student assigned to batch successfully'
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};
exports.getLeaderboard = async (req, res) => {
  console.log("🏆 getLeaderboard called");
  try {
    console.log("Querying users...");
    const users = await User.find()
      .select("name email role employeeId rewardPoints")
      .sort({ rewardPoints: -1 });

    console.log(`✅ Found ${users.length} users for leaderboard`);
    res.json({ success: true, users });
  } catch (err) {
    console.error("❌ Leaderboard error details:", err);
    res.status(500).json({ success: false, message: "Server error: " + err.message });
  }
};




// Block user
exports.blockUser = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(req.params.id, { isBlocked: true }, { new: true });
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ message: 'User blocked successfully', user });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Unblock user
exports.unblockUser = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(req.params.id, { isBlocked: false }, { new: true });
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ message: 'User unblocked successfully', user });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};
