// backend/controllers/judgeController.js
const axios = require("axios");
const Submission = require("../models/Submission");
const TestCase = require("../models/TestCase");
const ExamQuestion = require("../models/ExamQuestion");

// Use public Judge0 API (no authentication required)
const JUDGE0_BASE = process.env.JUDGE0_PUBLIC_URL || "https://ce.judge0.com";

const TIMEOUT_MS = parseInt(process.env.JUDGE0_TIMEOUT_MS || "12000", 10);
const POLL_MS = parseInt(process.env.JUDGE0_WAIT_MS || "1000", 10);

// Language mapping
const languageToJudge0Id = (lang) => {
    const map = {
        python: 71,
        python3: 71,
        javascript: 63,
        node: 63,
        c: 50,
        cpp: 54,
        "c++": 54,
        java: 62,
    };
    return map[String(lang).toLowerCase()] || 71;
};

// Normalize output for safe comparison
const normalize = (s) => (s || "").replace(/\r\n/g, "\n").trim();

// Poll Judge0 result
async function pollJudge0(token) {
    const start = Date.now();

    while (Date.now() - start < TIMEOUT_MS) {
        await new Promise((r) => setTimeout(r, POLL_MS));

        const res = await axios.get(`${JUDGE0_BASE}/submissions/${token}`, {
            params: { base64_encoded: false, fields: "*" }
        });

        const data = res.data;
        if (data.status && data.status.id > 2) {
            return data;
        }
    }

    return { status: { description: "Time Limit" } };
}

//
// MAIN CONTROLLER
//
exports.runCode = async (req, res) => {
    try {
        const { questionId, source, runType, language, testCases: providedTestCases, mainBlock } = req.body;
        const userId = req.user?.id;

        if (!source) {
            return res.status(400).json({ message: "Missing source code" });
        }

        // If testCases are provided directly (for embedded exam questions), use them
        // Otherwise, try to fetch from ExamQuestion model
        let testCases = [];
        let questionLanguage = language;
        let questionMarks = 10; // default
        let questionMainBlock = mainBlock || ""; // Hidden code block

        if (providedTestCases && Array.isArray(providedTestCases)) {
            // Test cases provided directly (embedded exam questions)
            testCases = providedTestCases;
        } else if (questionId) {
            // Try to fetch from ExamQuestion model
            try {
                const question = await ExamQuestion.findById(questionId).populate("testCases");
                if (question) {
                    testCases = question.testCases || [];
                    questionLanguage = questionLanguage || question.language;
                    questionMarks = question.marks || 10;
                    questionMainBlock = questionMainBlock || question.mainBlock || "";
                }
            } catch (err) {
                // If questionId is not a valid ObjectId, just continue with empty testCases
                console.log("Could not fetch question by ID, using provided data");
            }

        }

        // Combine student code with main block (if provided)
        // This allows admin to hide the main execution logic
        let fullCode = source;
        if (questionMainBlock && questionMainBlock.trim()) {
            fullCode = source + "\n\n" + questionMainBlock;
            console.log("Combined code with main block");
        }

        // SELECT TEST CASES
        let selectedTestCases = [];
        if (runType === "sample") {
            selectedTestCases = testCases.filter((t) => !t.isHidden);
        } else if (runType === "all" || runType === "test_all") {
            selectedTestCases = testCases;
        }

        // For simple run (no testcases)
        const lang = questionLanguage || "python";
        const langId = languageToJudge0Id(lang);

        let results = [];
        let passed = 0;

        //
        // CASE 1 — JUST RUN CODE without testcases
        //
        if (runType === "run") {
            const payload = {
                source_code: fullCode,
                language_id: langId,
                stdin: "",
            };

            const createResp = await axios.post(
                `${JUDGE0_BASE}/submissions?wait=false&base64_encoded=false`,
                payload,
                {
                    headers: { "Content-Type": "application/json" }
                }
            );

            const token = createResp.data.token;
            const judgeRes = await pollJudge0(token);

            const result = {
                testCaseId: null,
                stdout: judgeRes.stdout || "",
                stderr: judgeRes.stderr || "",
                compile_output: judgeRes.compile_output || "",
                status: judgeRes.status?.description || "Unknown",
                time: judgeRes.time || 0,
            };

            return res.json({
                submission: {
                    results: [result],
                    passed: 0,
                    total: 0,
                    status: result.status,
                },
            });
        }

        //
        // CASE 2 & 3 — SAMPLE or ALL testcases
        //
        for (const tc of selectedTestCases) {
            const payload = {
                source_code: fullCode,
                language_id: langId,
                stdin: tc.input || "",
                expected_output: tc.expectedOutput || "",
            };

            const createResp = await axios.post(
                `${JUDGE0_BASE}/submissions?wait=false&base64_encoded=false`,
                payload,
                {
                    headers: { "Content-Type": "application/json" }
                }
            );

            const token = createResp.data.token;
            const judgeRes = await pollJudge0(token);

            const stdout = normalize(judgeRes.stdout);
            const expected = normalize(tc.expectedOutput);

            const isAccepted =
                stdout === expected && judgeRes.status?.description === "Accepted";

            if (isAccepted) passed++;

            const resultItem = {
                testCaseId: tc._id,
                isHidden: tc.isHidden || false,
                input: tc.input || "",  // Add input for results page
                expectedOutput: tc.expectedOutput || "",  // Add expected output for results page
                // CRITICAL: Only hide output for "test_all" (Run Tests button)
                // For "all" (Submit Code button), show actual output so submission is scored correctly
                stdout: (tc.isHidden && runType === "test_all")
                    ? "🔒 Hidden test case - Submit the exam to see the output"
                    : stdout,
                stderr: (tc.isHidden && runType === "test_all") ? "" : (judgeRes.stderr || ""),
                compile_output: (tc.isHidden && runType === "test_all") ? "" : (judgeRes.compile_output || ""),
                status: isAccepted ? "accepted" : (judgeRes.status?.description || "").toLowerCase(),
                time: judgeRes.time || 0,
            };

            results.push(resultItem);
        }

        //
        // SAVE SUBMISSION IF FINAL
        //
        let submissionDoc = null;

        if (runType === "all" && userId) {
            submissionDoc = new Submission({
                examId: null,
                questionId: questionId,
                userId,
                language: lang,
                source,
                results,
                passed,
                total: results.length,
                score: (passed / (results.length || 1)) * questionMarks,
            });

            await submissionDoc.save();
        }

        res.json({
            submission:
                submissionDoc ||
                {
                    results,
                    passed,
                    total: results.length,
                    status: passed === results.length ? "accepted" : "failed",
                },
        });
    } catch (err) {
        console.error("Judge runCode error:", err);
        res.status(500).json({ message: "Server error", error: err.message });
    }
};
