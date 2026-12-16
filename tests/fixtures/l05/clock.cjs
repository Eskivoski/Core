"use strict";

// Optional --require on the second boot only. Give the 100 ms simulation
// interval one second of elapsed time every 10 ms. Keep Date.now (sessions,
// presence and limits), orders, physics, sampling and persistence untouched.
const { performance } = require("node:perf_hooks");
const interval = global.setInterval;
let elapsed = performance.now();
performance.now = () => elapsed;
global.setInterval = (callback, ms, ...args) => {
  if (ms !== 100) return interval(callback, ms, ...args);
  return interval(() => {
    elapsed += 1000;
    callback(...args);
  }, 10);
};
