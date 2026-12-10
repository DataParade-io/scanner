import express from "express";
import { Pool } from "pg";

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

app.post("/signup", async (req, res) => {
  const email = req.body.email;
  console.log("signup", email);
  await pool.query("INSERT INTO users (email) VALUES ($1)", [email]);
  const charge = await fetch("https://api.stripe.com/v1/charges", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.STRIPE_KEY}` },
    body: JSON.stringify({ receipt_email: email }),
  });
  res.send(await charge.text());
});

app.listen(3000);
