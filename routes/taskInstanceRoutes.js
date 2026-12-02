const express = require("express");
const taskController = require("../controllers/taskController");

const router = express.Router();

router.patch("/:instanceId/deadline", taskController.updateTaskInstanceDeadline);
router.patch("/:instanceId/status", taskController.updateTaskInstanceStatus);

module.exports = router;
