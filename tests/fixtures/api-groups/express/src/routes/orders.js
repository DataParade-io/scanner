const express = require("express");
const ordersRouter = express.Router();

ordersRouter.get("/", (req, res) => res.json([]));
ordersRouter.delete("/:id", (req, res) => res.status(204).end());

module.exports = ordersRouter;
