const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const path = require("path");
const mongoose = require("mongoose");

const app = express();
const PORT = 5000;

// ✅ 1. MIDDLEWARE FIRST
app.use(cors({ origin: "*", credentials: true }));
app.use(express.json());
app.use(express.static(__dirname));

// ✅ 2. MONGODB CONNECTION
const MONGO_URI = "mongodb://localhost:27017/mindease";
mongoose.connect(MONGO_URI)
  .then(() => {
    console.log("✅  MongoDB connected!");
  })
  .catch(err => {
    console.error("❌  MongoDB connection error:", err.message);
    console.log("⚠️  Running without database for now...");
  });

// ─── Mongoose Schemas ─────────────────────────────────────────────────────────

const moodLogSchema = new mongoose.Schema({
  emoji: String,
  label: String,
  date: { type: Date, default: Date.now }
});

const messageSchema = new mongoose.Schema({
  therapistId: String,
  sender: String,
  text: String,
  createdAt: { type: Date, default: Date.now }
});
const journalSchema = new mongoose.Schema({
  date: String,
  mood: { type: String, default: "🙂" },
  text: String,
  createdAt: { type: Date, default: Date.now }
});

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true },
  plan: { type: String, default: "Free" },
  streak: { type: Number, default: 1 },
  sessionsCount: { type: Number, default: 0 },
  wellnessScore: { type: Number, default: 60 },
  anxietyLevel: { type: Number, default: 50 },
  messages: [messageSchema],
  moodLogs: [moodLogSchema],
  journalEntries: [journalSchema],
}, { timestamps: true });

const User = mongoose.model("User", userSchema);

// ─── Sessions (in-memory token store) ────────────────────────────────────────
const sessions = new Map();

// ─── Helpers ──────────────────────────────────────────────────────────────────
function hashPassword(pw) {
  return crypto.createHash("sha256").update(pw + "mindease_salt").digest("hex");
}

function generateToken() {
  return crypto.randomBytes(32).toString("hex");
}

async function getUserFromReq(req) {
  const auth = req.headers.authorization || "";
  const token = auth.replace("Bearer ", "").trim();
  if (!token) return null;
  const userId = sessions.get(token);
  if (!userId) return null;
  const user = await User.findById(userId);
  return user ? { user, token } : null;
}

// ─── SEED DEMO USER ───────────────────────────────────────────────────────────
async function seedDemoUser() {
  try {
    const exists = await User.findOne({ email: "user@gmail.com" });
    if (!exists) {
      await User.create({
        name: "Alex Johnson", email: "user@gmail.com",
        password: hashPassword("1234"), plan: "Pro",
        streak: 14, sessionsCount: 12, wellnessScore: 78, anxietyLevel: 32,
        journalEntries: [
          { date: "Mon, 9 Mar", mood: "🙂", text: "Did the breathing exercise. Felt calmer in the afternoon." },
          { date: "Sun, 8 Mar", mood: "😔", text: "Hard day. Anxiety in the morning but meditation helped." }
        ]
      });
      console.log("✅  Demo user seeded → user@gmail.com / 1234");
    }
  } catch (e) { console.error("Seed error:", e.message); }
}
mongoose.connection.once("open", seedDemoUser);

// ─── AUTH ROUTES ──────────────────────────────────────────────────────────────

app.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ success: false, message: "Email and password are required" });

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user || user.password !== hashPassword(password))
      return res.status(401).json({ success: false, message: "Invalid email or password" });

    const token = generateToken();
    sessions.set(token, user._id.toString());

    return res.json({
      success: true, message: "Login successful", token,
      user: { id: user._id, name: user.name, email: user.email, plan: user.plan }
    });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.post("/signup", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password)
      return res.status(400).json({ success: false, message: "All fields are required" });
    if (password.length < 4)
      return res.status(400).json({ success: false, message: "Password must be at least 4 characters" });

    const exists = await User.findOne({ email: email.toLowerCase().trim() });
    if (exists)
      return res.status(409).json({ success: false, message: "An account with this email already exists" });

    const user = await User.create({
      name, email: email.toLowerCase().trim(), password: hashPassword(password)
    });

    const token = generateToken();
    sessions.set(token, user._id.toString());

    return res.status(201).json({
      success: true, message: "Account created successfully", token,
      user: { id: user._id, name: user.name, email: user.email, plan: user.plan }
    });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.post("/logout", (req, res) => {
  const token = (req.headers.authorization || "").replace("Bearer ", "").trim();
  sessions.delete(token);
  res.json({ success: true, message: "Logged out" });
});

// ─── PROTECTED ROUTES ─────────────────────────────────────────────────────────

app.get("/me", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    const { user } = result;
    res.json({
      success: true,
      user: {
        id: user._id, name: user.name, email: user.email, plan: user.plan,
        streak: user.streak, sessionsCount: user.sessionsCount,
        wellnessScore: user.wellnessScore, anxietyLevel: user.anxietyLevel
      }
    });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.post("/mood", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    const { emoji, label } = req.body;
    if (!emoji || !label) return res.status(400).json({ success: false, message: "Mood data required" });
    result.user.moodLogs.push({ emoji, label });
    await result.user.save();
    res.json({ success: true, message: `Mood logged: ${emoji} ${label}` });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.get("/mood", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    res.json({ success: true, moods: result.user.moodLogs.slice(-7) });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.post("/journal", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    const { text, mood } = req.body;
    if (!text) return res.status(400).json({ success: false, message: "Journal text required" });
    const entry = {
      date: new Date().toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" }),
      mood: mood || "🙂", text
    };
    result.user.journalEntries.unshift(entry);
    await result.user.save();
    res.json({ success: true, message: "Journal entry saved", entry });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.get("/journal", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    res.json({ success: true, entries: result.user.journalEntries });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.get("/dashboard-data", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    const { user } = result;
    res.json({
      success: true,
      data: {
        name: user.name, plan: user.plan, streak: user.streak,
        sessionsCount: user.sessionsCount, wellnessScore: user.wellnessScore,
        anxietyLevel: user.anxietyLevel,
        recentMoods: user.moodLogs.slice(-7),
        recentJournal: user.journalEntries.slice(0, 2)
      }
    });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

// ─── CHAT / AI REPLY ──────────────────────────────────────────────────────────
const OPENAI_KEY = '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';

app.post("/chat/reply", (req, res) => {
  getUserFromReq(req).then(result => {
    if (!result) return res.status(401).json({ success: false });
    const { messages, system } = req.body;
    fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${OPENAI_KEY}`
      },
      body: JSON.stringify({
        model: "gpt-4o",
        max_tokens: 300,
        messages: [
          { role: "system", content: system },
          ...messages.slice(-20)
        ]
      })
    })
      .then(response => response.json())
      .then(data => {
        res.json({ success: true, reply: data.choices[0].message.content });
      })
      .catch(error => {
        console.error(error);
        res.status(500).json({ success: false, error: "Server error" });
      });
  });
});

// ─── AI QUIZ REPORT ──────────────────────────────────────────
app.post("/api/generate-report", async (req, res) => {
  try {
    const { answers, scores } = req.body;
    const prompt = `
A user completed a mental health quiz.

Answers:
${JSON.stringify(answers)}

Scores:
${JSON.stringify(scores)}

Generate a mental wellness report in JSON format with:
title, subtitle, overview, insight, tags, actions,
wellbeingScore, stressScore, energyScore, therapistTag
`;
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${OPENAI_KEY}`
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: "You are a mental health assistant." },
          { role: "user", content: prompt }
        ],
        max_tokens: 800
      })
    });
    const data = await response.json();
    const report = data.choices[0].message.content;
    res.json({ report });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "AI report generation failed" });
  }
});

// ─── Static pages ─────────────────────────────────────────────────────────────
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "home.html")));
app.get("/chat", (req, res) => res.sendFile(path.join(__dirname, "chat.html")));
app.get("/booking", (req, res) => res.sendFile(path.join(__dirname, "booking.html")));
app.get("/quiz", (req, res) => res.sendFile(path.join(__dirname, "quiz.html")));
app.get("/dashboard", (req, res) => res.sendFile(path.join(__dirname, "dashboard.html")));

// ─── CHAT MESSAGES ───────────────────────────────────────────────────────────
app.get("/messages/:therapistId", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    const msgs = result.user.messages.filter(m => m.therapistId === req.params.therapistId);
    res.json({ success: true, messages: msgs });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

app.post("/api/chat", async (req, res) => {
  try {
    const { message } = req.body;
    const reply = "Main samajh raha hoon. Aap aur share karna chahenge?";
    res.json({ reply });
  } catch (err) {
    console.error(err);
    res.status(500).json({ reply: "Something went wrong." });
  }
});

// ─── UPDATE PROFILE ───────────────────────────────────────────────────────────
app.put("/me", async (req, res) => {
  try {
    const result = await getUserFromReq(req);
    if (!result) return res.status(401).json({ success: false, message: "Unauthorized" });
    const { name, email, password } = req.body;
    if (name) result.user.name = name;
    if (email) result.user.email = email.toLowerCase().trim();
    if (password && password.length >= 4) result.user.password = hashPassword(password);
    await result.user.save();
    res.json({
      success: true, message: "Profile updated",
      user: { name: result.user.name, email: result.user.email }
    });
  } catch (e) { res.status(500).json({ success: false, message: "Server error" }); }
});

// ✅ 3. APP.LISTEN — always last
app.listen(PORT, () => {
  console.log(`\n✅  MindEase server running at http://localhost:${PORT}`);
  console.log(`   Demo login: user@gmail.com / 1234\n`);
});