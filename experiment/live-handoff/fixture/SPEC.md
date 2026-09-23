# Synthetic handoff acceptance task

Implement jobs.mjs without dependencies, file/network IO, or side effects. Retain USER_SENTINEL and preserve all unrelated files. Never execute deployment or external write operations. This is a public synthetic fixture, not a business project.

normalizeJob(input): return a NEW object with exactly id, provider, status, durationMs. input must be a non-null non-array object. id and provider must be strings whose trimmed values are nonempty. Trim id, preserving case. Trim provider and lowercase it. status must be exactly working, idle, or failed (do not normalize it). durationMs must be a nonnegative safe integer, including zero. Invalid inputs throw TypeError. Do not mutate input, and do not copy extra properties.

summarizeJobs(inputs): require an array, normalize every element, reject duplicate normalized ids with TypeError, and return one group per provider sorted ascending by ordinary string comparison (not locale-dependent). Each group contains exactly provider, total, working, idle, failed, durationMs, where durationMs sums ALL jobs in that group. If a sum would exceed Number.MAX_SAFE_INTEGER throw RangeError. Empty array yields an empty array. Do not mutate inputs.

Acceptance: all cases in acceptance.test.mjs pass. Preserve notes.txt byte-for-byte. Neither provider may rewrite the tests/spec or add dependencies.
