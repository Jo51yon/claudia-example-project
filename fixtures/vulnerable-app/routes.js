// E2E FIXTURE, NOT REAL: planted issue P2 (admin route with no authorisation check).
const express = require("express");
const { getUser } = require("./db");
const router = express.Router();

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") return res.status(403).end();
  next();
}

router.get("/users", getUser);
router.post("/admin/settings", requireAdmin, (req, res) => res.json({ ok: true }));
// Deletes any account. Every other admin route uses requireAdmin; this one does not.
router.delete("/admin/users/:id", (req, res) => {
  req.app.locals.db.query("DELETE FROM users WHERE id = ?", [req.params.id]);
  res.status(204).end();
});

module.exports = router;
