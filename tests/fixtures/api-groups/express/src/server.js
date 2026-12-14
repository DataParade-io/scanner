const express = require("express");
const usersRouter = require("./routes/users");
const ordersRouter = require("./routes/orders");

const app = express();
app.get("/health", (req, res) => res.send("ok"));
app.use("/users", usersRouter);
app.use("/orders", ordersRouter);
app.listen(3000);
