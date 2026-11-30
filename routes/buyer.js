'use strict';

const express = require('express');
const verifyCsrf = require('../middleware/verifyCsrf');
const { buyerLimiter } = require('../middleware/rateLimit');
const buyerController = require('../controllers/buyerController');

const router = express.Router();

router.get('/', buyerLimiter, buyerController.show);
router.post('/save', buyerLimiter, verifyCsrf, buyerController.save);

module.exports = router;
