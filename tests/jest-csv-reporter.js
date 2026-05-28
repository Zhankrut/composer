import fs from 'fs';
import path from 'path';

export default class JestCsvReporter {
  constructor(globalConfig, options) {
    this._globalConfig = globalConfig;
    this._options = options;
  }

  onRunComplete(contexts, results) {
    const csvLines = [];
    // Header
    csvLines.push('Test Name,Status,Duration (ms),Error');

    results.testResults.forEach(testSuite => {
      testSuite.testResults.forEach(testCase => {
        const name = testCase.fullName.replace(/,/g, ' '); // Avoid commas in CSV
        const status = testCase.status;
        const duration = testCase.duration || 0;
        let error = '';
        if (testCase.failureMessages && testCase.failureMessages.length > 0) {
            error = testCase.failureMessages[0].split('\n')[0].replace(/,/g, ' ');
        }
        csvLines.push(`${name},${status},${duration},${error}`);
      });
    });

    const outputPath = path.resolve(process.cwd(), 'jest-results.csv');
    fs.writeFileSync(outputPath, csvLines.join('\n'), 'utf8');
    console.log(`\nTest results written to ${outputPath}`);
  }
}
