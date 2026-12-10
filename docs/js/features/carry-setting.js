export const CARRY_SETTING = 'zellous-voice-carry';
export const carryWanted = () => { try { return localStorage.getItem(CARRY_SETTING) !== '0'; } catch { return true; } };
