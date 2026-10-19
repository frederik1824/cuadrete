const recent = [];

export function recordSchedulerError() {
  recent.push({ type: 'scheduler', at: Date.now(), message: 'Error del programador' });
}

export function recentOperationalErrors(now = Date.now()) {
  while (recent.length && now - recent[0].at > 24 * 60 * 60 * 1000) recent.shift();
  return recent.slice(-10);
}

export function clearOperationalErrorsForTests() { recent.length = 0; }
