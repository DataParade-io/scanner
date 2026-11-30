export async function sendReceipt(email: string, firstName: string) {
  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    body: JSON.stringify({ to: email, first_name: firstName }),
  });
  return response.ok;
}
