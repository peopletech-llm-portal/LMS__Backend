const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../.env') });

// Import User model
const User = require('../models/User');

async function setupMainAdmin() {
  try {
    console.log('🔌 Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGO_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    console.log('✅ Connected to MongoDB');

    const adminEmail = process.env.MAIN_ADMIN_EMAIL;
    const adminPassword = process.env.MAIN_ADMIN_PASSWORD;

    if (!adminEmail || !adminPassword) {
      console.error('❌ Error: MAIN_ADMIN_EMAIL and MAIN_ADMIN_PASSWORD must be set in .env');
      process.exit(1);
    }

    console.log(`\n📧 Setting up admin user: ${adminEmail}`);

    // Check if admin already exists
    let admin = await User.findOne({ email: adminEmail });

    if (admin) {
      console.log('✏️  Admin user exists. Updating password...');
    } else {
      console.log('➕ Creating new admin user...');
      admin = new User({
        name: 'Admin',
        email: adminEmail,
        role: 'Admin',
      });
    }

    // Hash the password
    const salt = await bcrypt.genSalt(10);
    admin.passwordHash = await bcrypt.hash(adminPassword, salt);
    admin.role = 'Admin';

    // Save to database
    await admin.save();
    console.log('✅ Admin user saved successfully!');
    console.log(`   Email: ${admin.email}`);
    console.log(`   Role: ${admin.role}`);
    console.log(`   ID: ${admin._id}`);

    process.exit(0);
  } catch (error) {
    console.error('❌ Error setting up admin:', error.message);
    process.exit(1);
  }
}

// Run the setup
setupMainAdmin();
