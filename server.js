require("dotenv").config();

const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const multer = require('multer');
const path = require("path");

// Fix Mongoose deprecation warning
mongoose.set("strictQuery", false);

// Route imports
// Route imports
const authRoutes = require("./routes/authRoutes");
const userRoutes = require("./routes/userRoutes");
const courseRoutes = require("./routes/courseRoutes");
const courseContentProposalRoutes = require("./routes/courseContentProposalRoutes");
const batchRoutes = require("./routes/batchRoutes");
const examRoutes = require("./routes/examRoutes");
const adminExamRoutes = require("./routes/adminExamRoutes");
const resultRoutes = require("./routes/resultRoutes");
const leaderboardRoutes = require("./routes/leaderboardRoutes");
const certificateRoutes = require("./routes/certificateRoutes");
const trainerRoutes = require("./routes/trainerRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const progressRoutes = require("./routes/progressRoutes");
const pointsRoutes = require("./routes/pointsRoutes");
const rewatchRequestRoutes = require("./routes/rewatchRequestRoutes");
const blogRoutes = require('./routes/blogRoutes');
const adminBlogRoutes = require('./routes/adminBlogRoutes');
const debugRoutes = require('./routes/debugRoutes');
const reexamRoutes = require('./routes/reexamRoutes');

const app = express();
const PORT = process.env.PORT || 5000;

// ============================================
// 🧱 Middleware
// ============================================

app.use(cors());
app.use(express.json({ limit: "100mb" }));
app.use(express.urlencoded({ limit: "100mb", extended: true }));

// Serve uploaded files statically
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// ============================================
// 🧭 Routes
// ============================================

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/courses", courseRoutes);
app.use("/api/course-content-proposals", courseContentProposalRoutes);
app.use("/api/batches", batchRoutes);
app.use("/api/admin/exams", adminExamRoutes);
app.use("/api/exams", examRoutes);
app.use("/api/results", resultRoutes);
app.use("/api/leaderboard", leaderboardRoutes);
app.use("/api/certificates", certificateRoutes);
app.use("/api/trainers", trainerRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/progress", progressRoutes);
app.use("/api/judge", require("./routes/judgeRoutes"));
app.use("/api/points", pointsRoutes);
app.use("/api/rewatch", rewatchRequestRoutes);
app.use('/api/blogs', blogRoutes);                // trainee/public endpoints
app.use('/api/admin/blogs', adminBlogRoutes);     // admin endpoints
app.use('/api/debug', debugRoutes);                // debug endpoints
app.use('/api/reexam', reexamRoutes);             // re-exam request endpoints
const mindMapRoutes = require("./routes/mindMapRoutes");
app.use("/api/mindmap", mindMapRoutes);



// =======================================================================
// 🔧 FIX ROUTE — Add optionLabel (A/B/C/D) to ALL MCQ options globally
// =======================================================================
const Exam = require("./models/Exam");

app.get("/fix-all-exams-options", async (req, res) => {
  try {
    const exams = await Exam.find().lean(false); // important: no .lean()

    for (const exam of exams) {
      let updated = false;

      exam.questions.forEach((q) => {
        if (q.type === "mcq" && Array.isArray(q.options)) {
          q.options.forEach((opt, idx) => {
            if (!opt.optionLabel) {
              opt.optionLabel = String.fromCharCode(65 + idx); // A/B/C/D
              updated = true;
            }
          });
        }
      });

      if (updated) {
        await exam.save({ validateBeforeSave: false });  // 🚀 allows saving even if schema enums mismatch
      }
    }

    res.json({
      success: true,
      message: "All MCQ options updated with optionLabel successfully!",
    });

  } catch (err) {
    res.status(500).json({
      success: false,
      message: "Fix failed",
      error: err.message,
    });
  }
});

// ============================================
// Basic Error Handler
// ============================================

app.use((err, req, res, next) => {
  console.error(err && err.stack ? err.stack : err);

  // Multer-specific errors (file size, fileFilter etc.) -> 400
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ message: err.message });
  }

  // Custom file-filter errors use Error with message strings
  if (err && err.message && (err.message.includes('Invalid file type') || err.message.includes('Only video files') || err.message.includes('File must be an image'))) {
    return res.status(400).json({ message: err.message });
  }

  res.status(500).json({ message: "Server Error", error: err.message });
});

// ============================================
// MongoDB Connection with retry logic
// ============================================

const connectWithRetry = async (retries = 3, delay = 2000) => {
  const mongoUri = process.env.MONGO_URI || "mongodb://localhost:27017/peopletech-lms";
  const isRemote = mongoUri.includes("mongodb.net") || mongoUri.includes("mongodb+srv");

  console.log(`🔌 Attempting to connect to MongoDB...`);
  console.log(`📍 Connection type: ${isRemote ? "Remote (Atlas)" : "Local"}`);

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const connectionOptions = {
        useNewUrlParser: true,
        useUnifiedTopology: true,
        serverSelectionTimeoutMS: 30000,
        connectTimeoutMS: 30000,
      };

      if (isRemote) {
        connectionOptions.tls = true;
        connectionOptions.tlsAllowInvalidCertificates = true;
        connectionOptions.tlsAllowInvalidHostnames = true;
      }

      await mongoose.connect(mongoUri, connectionOptions);
      console.log("✅ MongoDB Connected Successfully");
      console.log(`📊 Database: ${mongoose.connection.name}`);
      return;
    } catch (error) {
      console.log(`⚠️ Connection attempt ${attempt}/${retries} failed`);
      console.error(`❌ Error details:`, error.message);

      if (attempt === retries) {
        console.error("\n❌ All connection attempts failed!");
        if (!isRemote && !process.env.MONGO_URI) {
          console.error(
            "💡 Tip: Make sure MongoDB is running locally, or set MONGO_URI in your .env file"
          );
        } else if (isRemote) {
          console.error("💡 Tip: Check your MongoDB Atlas connection string and network access");
        }
        throw error;
      }

      console.log(`⏳ Retrying in ${delay / 1000} seconds...`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
};

// ============================================
// GridFS Buckets
// ============================================

let gfsBucket;
let videoGfsBucket;

mongoose.connection.on("open", () => {
  try {
    gfsBucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
      bucketName: "courseImages",
    });
    global.gfsBucket = gfsBucket;
    console.log("✅ GridFSBucket 'courseImages' initialized successfully");

    videoGfsBucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
      bucketName: "fs",
    });
    global.videoGfsBucket = videoGfsBucket;
    console.log("✅ GridFSBucket 'fs' (videos) initialized successfully");

    // NEW: Blog Images Bucket
    const blogGfsBucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
      bucketName: "blogImages",
    });
    global.blogGfsBucket = blogGfsBucket;
    console.log("✅ GridFSBucket 'blogImages' initialized successfully");
  } catch (error) {
    console.error("❌ GridFSBucket initialization error:", error.message);
  }
});

mongoose.connection.on("error", (err) => {
  console.error("❌ MongoDB connection error:", err);
});

mongoose.connection.on("disconnected", () => {
  console.warn("⚠️ MongoDB disconnected");
});

// ============================================
// Start Server
// ============================================

const startServer = async () => {
  try {
    await connectWithRetry();

    const server = app.listen(PORT, () => {
      console.log(`✅ Server running on http://localhost:${PORT}`);
    });

    server.timeout = 60 * 60 * 1000;
    server.keepAliveTimeout = 65 * 1000;

    process.on("SIGINT", async () => {
      console.log("\n🛑 Shutting down gracefully...");
      server.close(async () => {
        await mongoose.connection.close();
        console.log("✅ MongoDB connection closed");
        process.exit(0);
      });
    });

    process.on("SIGTERM", async () => {
      console.log("\n🛑 SIGTERM received, shutting down...");
      server.close(async () => {
        await mongoose.connection.close();
        console.log("✅ MongoDB connection closed");
        process.exit(0);
      });
    });
  } catch (error) {
    console.error("❌ Failed to start server:", error.message);
    process.exit(1);
  }
};

// ============================================
// Global Error Handlers
// ============================================

process.on("uncaughtException", (err) => {
  console.error("💥 Uncaught Exception:", err);
  process.exit(1);
});

process.on("unhandledRejection", (err) => {
  console.error("💥 Unhandled Rejection:", err);
  process.exit(1);
});

startServer();
