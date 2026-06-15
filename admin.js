const express = require('express');
const router = express.Router();

router.post('/login', function(req, res) {
  var password = req.body && req.body.password;
  if (!password) {
    return res.status(400).json({ success: false, message: "Password required hai." });
  }
  var envPassword = (process.env.ADMIN_PASSWORD || "").toString().trim();
  if (password.toString().trim() === envPassword) {
    return res.json({ success: true, token: envPassword });
  }
  return res.status(401).json({ success: false, message: "Galat password." });
});

module.exports = router;
