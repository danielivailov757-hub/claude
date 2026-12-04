/* Runs Monte Carlo jobs off the main thread so the UI stays responsive. */
importScripts('stats.js');

self.onmessage = function (e) {
  const msg = e.data || {};
  try {
    self.postMessage({ id: msg.id, result: self.TradeStats.runJob(msg.type, msg.payload) });
  } catch (err) {
    self.postMessage({ id: msg.id, error: String((err && err.message) || err) });
  }
};
