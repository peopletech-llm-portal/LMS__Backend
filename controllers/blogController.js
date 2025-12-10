const Blog = require('../models/Blog');
const path = require('path');
const fs = require('fs');

exports.createBlog = async (req, res) => {
  try {
    console.log('📝 CreateBlog - req.body:', req.body);
    console.log('📝 CreateBlog - req.files:', req.files);

    // Must have req.user set by auth middleware
    const user = req.user;
    if (!user) return res.status(401).json({ message: 'Unauthorized' });

    const { title, body } = req.body;

    // Format author name to include employee ID
    let authorName = user.name || user.email || 'Unknown';
    if (user.employeeId) {
      authorName = `${user.name || user.email} (${user.employeeId})`;
    }

    const blogData = {
      title,
      body,
      author: user.id,
      authorName: authorName,
      authorImage: user.avatar || user.profileImage || ''
    };

    if (req.files) {
      if (req.files.video && req.files.video[0]) {
        blogData.video = {
          id: req.files.video[0].id,
          filename: req.files.video[0].filename
        };
      }
      if (req.files.images) {
        blogData.images = req.files.images.map(file => ({
          id: file.id,
          filename: file.filename
        }));
      }
    }

    const blog = new Blog(blogData);
    await blog.save();

    const mappedBlog = mapBlogFiles(blog);
    return res.status(201).json({ success: true, blog: mappedBlog });
  } catch (err) {
    console.error('❌ createBlog error:', err);
    return res.status(500).json({ message: 'Server error', error: err.message });
  }
};

const mapBlogFiles = (blog) => {
  const b = blog.toObject();

  // Map video
  if (b.video && b.video.filename) {
    b.video = `/api/blogs/file/${b.video.filename}`;
  } else if (typeof b.video === 'string') {
    // Legacy support
    b.video = b.video;
  }

  // Map images
  if (b.images && Array.isArray(b.images)) {
    b.images = b.images.map(img => {
      if (img && img.filename) {
        return `/api/blogs/file/${img.filename}`;
      } else if (typeof img === 'string') {
        // Legacy support
        return img;
      }
      return img;
    });
  }

  b.views = blog.viewedBy ? blog.viewedBy.length : 0;
  return b;
};

exports.getApprovedBlogs = async (req, res) => {
  try {
    const blogs = await Blog.find({ status: 'approved' }).sort({ createdAt: -1 }).limit(50);

    // Map to include views count from viewedBy length
    const blogsWithViews = blogs.map(blog => {
      const b = blog.toObject();
      b.views = blog.viewedBy ? blog.viewedBy.length : 0;
      return b;
    });

    res.json({ blogs: blogsWithViews });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.getMyBlogs = async (req, res) => {
  try {
    const userId = req.user.id;
    const blogs = await Blog.find({ author: userId }).sort({ createdAt: -1 });
    const blogsWithViews = blogs.map(mapBlogFiles);
    res.json({ blogs: blogsWithViews });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.getBlogById = async (req, res) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Not found' });

    // Track unique view - only add user if they haven't viewed before
    const userId = req.user.id;
    if (!blog.viewedBy.includes(userId)) {
      blog.viewedBy.push(userId);
      await blog.save();
    }

    const blogData = mapBlogFiles(blog);
    res.json({ blog: blogData });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.likeBlog = async (req, res) => {
  try {
    const userId = req.user.id;
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Not found' });

    const idx = blog.likes.findIndex(id => id.toString() === userId);
    if (idx === -1) {
      blog.likes.push(userId);
    } else {
      blog.likes.splice(idx, 1); // toggle
    }
    await blog.save();
    res.json({ likesCount: blog.likes.length, liked: idx === -1 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.commentBlog = async (req, res) => {
  try {
    const user = req.user;
    const { text } = req.body;
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Not found' });

    blog.comments.push({ userId: user.id, userName: user.name || user.email, text });
    await blog.save();
    res.json({ comments: blog.comments });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// Admin
exports.getPendingBlogs = async (req, res) => {
  try {
    const blogs = await Blog.find({ status: 'pending' }).sort({ createdAt: 1 });
    const blogsWithViews = blogs.map(mapBlogFiles);
    res.json({ requests: blogsWithViews });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.approveBlog = async (req, res) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Not found' });
    blog.status = 'approved';
    blog.rejectReason = undefined;
    await blog.save();
    res.json({ message: 'Blog approved', blog });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.rejectBlog = async (req, res) => {
  try {
    const { reason } = req.body;
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Not found' });
    blog.status = 'rejected';
    blog.rejectReason = reason || 'Rejected by admin';
    await blog.save();
    res.json({ message: 'Blog rejected', blog });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.deleteBlog = async (req, res) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Not found' });

    // If points were claimed, deduct them from the user
    if (blog.pointsClaimed) {
      const User = require('../models/User');
      const author = await User.findById(blog.author);
      if (author) {
        author.rewardPoints = Math.max(0, (author.rewardPoints || 0) - 50); // Deduct 50 points
        await author.save();
        console.log(`[deleteBlog] Deducted 50 points from user ${author.name} (${author._id})`);
      }
    }

    await Blog.findByIdAndDelete(req.params.id);
    res.json({ message: 'Blog deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// User deletes their own blog
exports.deleteMyBlog = async (req, res) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Blog not found' });

    // Check if the user is the author
    if (blog.author.toString() !== req.user.id) {
      return res.status(403).json({ message: 'You can only delete your own blogs' });
    }

    // If points were claimed, deduct them from the user
    if (blog.pointsClaimed) {
      const User = require('../models/User');
      const author = await User.findById(blog.author);
      if (author) {
        author.rewardPoints = Math.max(0, (author.rewardPoints || 0) - 50); // Deduct 50 points
        await author.save();
        console.log(`[deleteMyBlog] Deducted 50 points from user ${author.name} (${author._id})`);
      }
    }

    await Blog.findByIdAndDelete(req.params.id);
    res.json({ message: 'Blog deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// Claim reward points for approved blog
exports.claimBlogPoints = async (req, res) => {
  try {
    const blog = await Blog.findById(req.params.id);
    if (!blog) return res.status(404).json({ message: 'Blog not found' });

    // Check if the user is the author
    if (blog.author.toString() !== req.user.id) {
      return res.status(403).json({ message: 'You can only claim points for your own blogs' });
    }

    // Check if blog is approved
    if (blog.status !== 'approved') {
      return res.status(400).json({ message: 'Blog must be approved to claim points' });
    }

    // Check if points already claimed
    if (blog.pointsClaimed) {
      return res.status(400).json({ message: 'Points already claimed for this blog' });
    }

    // Award points to user
    const User = require('../models/User');
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    user.rewardPoints = (user.rewardPoints || 0) + 50; // Award 50 points
    await user.save();

    // Mark points as claimed
    blog.pointsClaimed = true;
    await blog.save();

    console.log(`[claimBlogPoints] Awarded 50 points to user ${user.name} (${user._id}) for blog ${blog._id}`);

    res.json({
      message: 'Points claimed successfully!',
      rewardPoints: user.rewardPoints,
      pointsEarned: 50
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};
