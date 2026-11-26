import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatGeminiQuotaErrorMessage,
  isQuota429Error,
  parseGeminiQuotaErrorDetails,
  parseRetryDelayToMs
} from './geminiQuotaError';

test('parseRetryDelayToMs parses seconds, fractional seconds, minutes+seconds, and milliseconds', () => {
  assert.equal(parseRetryDelayToMs('42s'), 42000);
  assert.equal(parseRetryDelayToMs('18.5s'), 18500);
  assert.equal(parseRetryDelayToMs('1m30s'), 90000);
  assert.equal(parseRetryDelayToMs('1500ms'), 1500);
  assert.equal(parseRetryDelayToMs(''), null);
});

test('parseGeminiQuotaErrorDetails extracts structured QuotaFailure violations, RetryInfo retryDelay, and sanitizes keys', () => {
  const sdkJsonError = new Error(
    `got status: 429 Too Many Requests. ${JSON.stringify({
      error: {
        code: 429,
        message:
          'You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 5, model: gemini-4-hydrogen\nPlease retry in 42.318s. key=AIzaSySecretKey1234567890123456',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric:
                  'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
                quotaDimensions: { location: 'global', model: 'gemini-4-hydrogen' },
                quotaValue: '5'
              }
            ]
          },
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '42s'
          }
        ]
      }
    })}`
  );

  assert.equal(isQuota429Error(sdkJsonError), true);

  const parsed = parseGeminiQuotaErrorDetails(sdkJsonError);
  assert.equal(parsed.statusCode, 429);
  assert.equal(parsed.rpcStatus, 'RESOURCE_EXHAUSTED');
  assert.equal(parsed.violations.length, 1);
  assert.equal(
    parsed.violations[0].quotaId,
    'GenerateRequestsPerMinutePerProjectPerModel-FreeTier'
  );
  assert.equal(parsed.violations[0].quotaValue, '5');
  assert.equal(parsed.violations[0].model, 'gemini-4-hydrogen');
  assert.ok(parsed.violations[0].labelVi.includes('RPM'));
  assert.ok(parsed.violations[0].labelVi.includes('Free Tier'));
  assert.equal(parsed.retryAfterSeconds, 43);
  assert.equal(parsed.retryDelayRaw, '42s');
  assert.equal(parsed.isDailyLimit, false);
  assert.equal(parsed.isZeroLimit, false);
  assert.ok(!parsed.googleMessage.includes('AIzaSySecretKey1234567890123456'));

  const formatted = formatGeminiQuotaErrorMessage('gemini-4-hydrogen', sdkJsonError);
  assert.ok(formatted.message.includes('gemini-4-hydrogen'));
  assert.ok(formatted.message.includes('Chỉ số bị chặn:'));
  assert.ok(formatted.message.includes('giới hạn: 5'));
  assert.ok(formatted.message.includes('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'));
  assert.ok(formatted.message.includes('Thời gian chờ Google yêu cầu: 43 giây'));
  assert.ok(formatted.message.includes('Chi tiết gốc từ Google:'));
});

test('parseGeminiQuotaErrorDetails detects TPM, RPD daily limit, and limit=0 cleanly', () => {
  const dailyZeroErr = new Error(
    JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 0',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric:
                  'generativelanguage.googleapis.com/generate_content_free_tier_input_token_count',
                quotaId: 'GenerateContentInputTokensPerModelPerMinute-FreeTier',
                quotaValue: '0'
              },
              {
                quotaMetric:
                  'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                quotaValue: '20'
              }
            ]
          }
        ]
      }
    })
  );

  const formatted = formatGeminiQuotaErrorMessage('gemini-4-neon', dailyZeroErr);
  assert.equal(formatted.details.isZeroLimit, true);
  assert.equal(formatted.details.isDailyLimit, true);
  assert.ok(formatted.message.includes('TPM'));
  assert.ok(formatted.message.includes('RPD'));
  assert.ok(formatted.message.includes('giới hạn: 0'));
});
