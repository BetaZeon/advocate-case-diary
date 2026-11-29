const path = require('path');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/src/**/__tests__/**/*.test.ts?(x)'],
  // Same single-copy rule as metro.config.js for workspace packages.
  moduleNameMapper: {
    '^react$': path.join(__dirname, 'node_modules/react'),
    '^@tanstack/react-query$': path.join(__dirname, 'node_modules/@tanstack/react-query'),
    '^@/(.*)$': '<rootDir>/src/$1',
  },
};
