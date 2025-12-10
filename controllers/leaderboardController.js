const User = require('../models/User');

// Get leaderboard - top N users by rewardPoints (default N=100)
exports.getLeaderboard = async (req, res) => {
  try {
    const N = parseInt(req.query.top) || 100;
    const users = await User.find().sort({ rewardPoints: -1 }).select('name role employeeId rewardPoints').limit(N).lean();
    // Add rank
    users.forEach((u, idx) => { u.rank = idx + 1; });
    res.json(users);
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};

// Get the current user's rank and rewardPoints
exports.getUserRank = async (req, res) => {
  try {
    const leaderboard = await User.find().sort({ rewardPoints: -1 }).select('_id').lean();
    const rank = leaderboard.findIndex(u => u._id.toString() === req.user.id) + 1;
    const user = await User.findById(req.user.id).select('name role rewardPoints');
    res.json({ ...user._doc, rank });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
};
