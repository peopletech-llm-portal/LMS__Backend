const express = require("express");
const router = express.Router();
const { runCode } = require("../controllers/judgeController");
const auth = require("../middlewares/authMiddleware");

router.post("/run", auth, runCode);

module.exports = router;
