// Match the repository's test runners; Windows often has python.exe but no python3.exe.
export const pythonCommand = process.env.XSCRIPT_TEST_PYTHON || process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
