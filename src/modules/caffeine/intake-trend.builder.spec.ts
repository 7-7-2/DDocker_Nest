import { DateUtil } from '../../common/utils/date.util';
import {
  IntakeTrendBuilder,
  createIntakeTrendContext,
  DetailedIntake,
} from './intake-trend.builder';

// Fixed UTC anchor converted to KST so the spec never depends on the machine timezone.
const anchor = DateUtil.toKst('2024-06-16'); // Sunday

const intakes: DetailedIntake[] = [
  {
    id: 1,
    caffeine: 150,
    created_at: new Date('2024-06-16T01:00:00Z'),
    brand_id: 1,
    brand_name: 'Starbucks',
  },
  {
    id: 2,
    caffeine: 300,
    created_at: new Date('2024-06-16T05:00:00Z'),
    brand_id: 1,
    brand_name: 'Starbucks',
  },
  {
    id: 3,
    caffeine: 100,
    created_at: new Date('2024-06-15T01:00:00Z'),
    brand_id: 2,
    brand_name: 'Mega Coffee',
  },
];

const buildTrend = (
  unit: 'weekly' | 'monthly',
  source: DetailedIntake[] = intakes,
) => {
  const context = createIntakeTrendContext(anchor, unit);
  return new IntakeTrendBuilder(context, source, source)
    .buildChart()
    .buildMetrics()
    .buildThresholds()
    .buildRankings()
    .getResult();
};

describe('IntakeTrendBuilder', () => {
  describe('createIntakeTrendContext', () => {
    it('builds seven weekly buckets ending with the current monday to sunday week', () => {
      const context = createIntakeTrendContext(anchor, 'weekly');

      expect(context.chartRanges).toHaveLength(7);
      expect(context.daysInPeriod).toBe(7);
      expect(context.chartRanges[6].start.format('YYYY-MM-DD')).toBe(
        '2024-06-10',
      );
      expect(context.chartRanges[6].end.format('YYYY-MM-DD')).toBe(
        '2024-06-16',
      );
    });

    it('builds seven monthly buckets ending with the current month', () => {
      const context = createIntakeTrendContext(anchor, 'monthly');

      expect(context.chartRanges).toHaveLength(7);
      expect(context.daysInPeriod).toBe(30); // June
      expect(context.chartRanges[6].start.format('YYYY-MM')).toBe('2024-06');
    });
  });

  describe('buildMetrics', () => {
    it('counts the cups and the days that had an intake over the period length', () => {
      const result = buildTrend('weekly');

      expect(result.metrics.sum).toBe(3);
      expect(result.metrics.totalDays).toBe(2);
      expect(result.metrics.dailyAverage).toBe(0.4); // 3 cups over 7 days
    });
  });

  describe('buildThresholds', () => {
    it('counts a day as excessive above 400mg and as moderate up to 400mg', () => {
      const result = buildTrend('weekly');

      expect(result.threshold.excessiveCount).toBe(1); // 06-16: 450mg
      expect(result.threshold.moderateCount).toBe(1); // 06-15: 100mg
    });

    it('treats a 400mg day as moderate, not excessive', () => {
      const result = buildTrend('weekly', [
        {
          id: 1,
          caffeine: 400,
          created_at: new Date('2024-06-16T10:00:00Z'),
          brand_id: 1,
          brand_name: 'Starbucks',
        },
      ]);

      expect(result.threshold.excessiveCount).toBe(0);
      expect(result.threshold.moderateCount).toBe(1);
    });
  });

  describe('buildRankings', () => {
    it('ranks the brands by the number of cups, highest first', () => {
      const result = buildTrend('weekly');

      expect(result.ranking[0]).toMatchObject({ brand: 'Starbucks', cups: 2 });
      expect(result.ranking[1]).toMatchObject({
        brand: 'Mega Coffee',
        cups: 1,
      });
    });
  });

  describe('buildChart', () => {
    it('returns one bucket per range in the period, ending with the current week', () => {
      const result = buildTrend('weekly');

      expect(result.chart).toHaveLength(7);
      expect(result.chart[6]).toMatchObject({ label: '06.10 - 06.16' });
    });
  });
});
