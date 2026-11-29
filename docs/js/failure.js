export const reportFailure = (what, error) => console.warn(what + ': ' + ((error && error.message) || error || 'unknown'));
