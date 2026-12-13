import express from "express";

const app = express();
const PORT = process.env.PORT || 5000;

// Basic health check so we can verify the server boots cleanly in Phase 1
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.listen(PORT, () => {
  console.log(`Alpha server listening on http://localhost:${PORT}`);
});
