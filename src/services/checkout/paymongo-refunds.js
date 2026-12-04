const axios = require('axios');
const { verifiedPaymentFacts } = require('./provider-payment-facts');
const BASE = 'https://api.paymongo.com/v1';
function config(key) {
  const secret = process.env.PAYMONGO_SECRET_KEY;
  if (!secret) throw new Error('PayMongo credentials are unavailable.');
  return { timeout: 20000, headers: { accept: 'application/json', 'Content-Type': 'application/json',
    authorization: `Basic ${Buffer.from(`${secret}:`).toString('base64')}`,
    ...(key ? { 'Idempotency-Key': key } : {}) } };
}
async function retrievePayment(paymentId) {
  const response = await axios.get(`${BASE}/payments/${encodeURIComponent(paymentId)}`, config());
  const payment = response.data?.data;
  if (payment?.id !== paymentId || payment?.attributes?.status !== 'paid') throw new Error('Successful payment could not be verified.');
  return { payment, ...verifiedPaymentFacts(payment) };
}
async function createRefund(request) {
  const err = new Error('Electronic PayMongo refund execution has been disabled. Approved refunds must be claimed manually in cash at YUS Party Favors.');
  err.code = 'PAYMONGO_REFUNDS_DISABLED';
  err.statusCode = 409;
  throw err;
}
async function retrieveRefund(id) {
  const response = await axios.get(`${BASE}/refunds/${encodeURIComponent(id)}`, config());
  if (response.data?.data?.id !== id) throw new Error('Provider refund reference did not match.');
  return response.data.data;
}
module.exports = { retrievePayment, createRefund, retrieveRefund };
