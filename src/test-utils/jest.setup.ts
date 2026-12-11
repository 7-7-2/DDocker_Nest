import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';

// intake-trend.builder uses startOf/endOf('isoWeek'); extend it once for every suite.
dayjs.extend(isoWeek);

jest.mock('nanoid', () => ({
  nanoid: jest.fn(() => 'test-nanoid'),
}));

jest.mock('uuid', () => ({
  v4: jest.fn(() => 'test-uuid'),
}));

// Global RxJS interval mock to prevent open handles in tests
jest.mock('rxjs', () => {
  const original = jest.requireActual('rxjs');
  return {
    ...original,
    interval: jest.fn(() => original.NEVER),
  };
});
