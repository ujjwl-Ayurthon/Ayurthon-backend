// resources.js — /api/resources
// Public:  GET /            -> active items for the landing page
//                             { items: [...], books: [...], papers: [...] }  (books/papers kept for older frontends)
// Admin:   GET /all, POST /, PUT /:id, DELETE /:id   (header: x-admin-token)
var express  = require('express');
var router   = express.Router();
var Resource = require('./Resource');

function adminAuth(req, res, next) {
  var token = req.headers['x-admin-token'] || (req.headers['authorization'] || '').replace('Bearer ', '');
  if (!token || token !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  next();
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\/\S+$/i.test(value.trim());
}

function cleanBody(body, partial) {
  var out = {};
  var errors = [];
  body = body || {};

  if (!partial || body.kind !== undefined) {
    if (body.kind !== 'book' && body.kind !== 'paper') errors.push('kind "book" ya "paper" hona chahiye.');
    else out.kind = body.kind;
  }
  if (!partial || body.title !== undefined) {
    var title = (body.title || '').toString().trim();
    if (!title) errors.push('Title required hai.');
    else out.title = title.slice(0, 200);
  }
  if (!partial || body.url !== undefined) {
    if (!isHttpUrl(body.url)) errors.push('Link http:// ya https:// se shuru hona chahiye.');
    else out.url = body.url.trim();
  }
  if (body.samhita !== undefined) {
    var samhita = (body.samhita || 'other').toString().trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,40}$/.test(samhita)) errors.push('Samhita key sirf a-z, 0-9, _ ya - ho sakta hai.');
    else out.samhita = samhita;
  } else if (!partial) {
    out.samhita = 'other';
  }
  if (body.subtitle !== undefined) out.subtitle = (body.subtitle || '').toString().trim().slice(0, 120);
  if (body.order !== undefined) {
    var order = parseInt(body.order, 10);
    out.order = isNaN(order) ? 0 : order;
  }
  if (body.active !== undefined) out.active = body.active === true || body.active === 'true';

  return { data: out, errors: errors };
}

function sortSpec() {
  return { kind: 1, order: 1, created_at: -1 };
}

// Public list
router.get('/', function(req, res) {
  Resource.find({ active: true }).sort(sortSpec()).lean()
    .then(function(items) {
      res.json({
        success: true,
        items:  items,
        books:  items.filter(function(r) { return r.kind === 'book'; }),
        papers: items.filter(function(r) { return r.kind === 'paper'; })
      });
    })
    .catch(function(err) { res.status(500).json({ success: false, error: err.message }); });
});

// Admin list (includes hidden items)
router.get('/all', adminAuth, function(req, res) {
  Resource.find({}).sort(sortSpec()).lean()
    .then(function(items) { res.json({ success: true, resources: items }); })
    .catch(function(err) { res.status(500).json({ success: false, error: err.message }); });
});

router.post('/', adminAuth, function(req, res) {
  var parsed = cleanBody(req.body, false);
  if (parsed.errors.length) return res.status(400).json({ success: false, message: parsed.errors.join(' ') });
  Resource.create(parsed.data)
    .then(function(item) { res.status(201).json({ success: true, resource: item }); })
    .catch(function(err) { res.status(500).json({ success: false, error: err.message }); });
});

router.put('/:id', adminAuth, function(req, res) {
  var parsed = cleanBody(req.body, true);
  if (parsed.errors.length) return res.status(400).json({ success: false, message: parsed.errors.join(' ') });
  Resource.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true })
    .then(function(item) {
      if (!item) return res.status(404).json({ success: false, message: 'Resource nahi mila.' });
      res.json({ success: true, resource: item });
    })
    .catch(function(err) { res.status(400).json({ success: false, error: err.message }); });
});

router.delete('/:id', adminAuth, function(req, res) {
  Resource.findByIdAndDelete(req.params.id)
    .then(function(item) {
      if (!item) return res.status(404).json({ success: false, message: 'Resource nahi mila.' });
      res.json({ success: true });
    })
    .catch(function(err) { res.status(400).json({ success: false, error: err.message }); });
});

module.exports = router;
