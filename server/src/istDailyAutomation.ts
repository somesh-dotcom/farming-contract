import { prisma } from './lib/prisma';

/**
 * IST Timezone Constants (IST = UTC + 5:30)
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface IstSyncResult {
  updated: number;
  skipped: number;
  total: number;
  istDate: string;
  targetDate: string;
}

/**
 * Get current date/time shifted into IST (read via UTC getters)
 */
export const getCurrentISTTime = (): Date => {
  return new Date(Date.now() + IST_OFFSET_MS);
};

/**
 * Get start of current IST day (00:00:00.000 IST) as a UTC Date
 */
export const getStartOfISTDay = (): Date => {
  const istNow = getCurrentISTTime();
  const istStart = new Date(istNow);
  istStart.setUTCHours(0, 0, 0, 0);
  return new Date(istStart.getTime() - IST_OFFSET_MS);
};

/**
 * Get noon of current IST day (12:00:00.000 IST = 06:30:00.000 UTC of the IST calendar day).
 * Using noon IST guarantees the same calendar date in both IST and UTC displays.
 */
export const getNoonOfISTDay = (): Date => {
  return new Date(getStartOfISTDay().getTime() + 12 * 60 * 60 * 1000);
};

/**
 * Get end of current IST day (23:59:59.999 IST) as a UTC Date
 */
export const getEndOfISTDay = (): Date => {
  return new Date(getStartOfISTDay().getTime() + DAY_MS - 1);
};

/**
 * Calculate milliseconds until next midnight IST
 */
export const getMsUntilMidnightIST = (): number => {
  const nextMidnightUTC = getStartOfISTDay().getTime() + DAY_MS;
  return Math.max(1000, nextMidnightUTC - Date.now());
};

/**
 * Update the date of all currently present market prices (latest record per product-location)
 * to today's IST date without duplicating rows.
 */
export const syncAllMarketPricesToIST = async (force: boolean = false): Promise<IstSyncResult> => {
  const istNow = getCurrentISTTime();
  const dayStart = getStartOfISTDay();
  const dayEnd = getEndOfISTDay();
  const targetDate = getNoonOfISTDay();
  const istDate = istNow.toISOString().split('T')[0];

  const marketPrices = await prisma.marketPrice.findMany({
    select: {
      id: true,
      productId: true,
      location: true,
      date: true,
    },
    orderBy: {
      date: 'desc',
    },
  });

  // Pick the latest existing record for each product-location combination currently present
  const latestByProductLocation = new Map<string, (typeof marketPrices)[number]>();
  for (const record of marketPrices) {
    const key = `${record.productId}::${record.location ?? ''}`;
    if (!latestByProductLocation.has(key)) {
      latestByProductLocation.set(key, record);
    }
  }

  const idsToUpdate: string[] = [];
  let skipped = 0;

  for (const latest of latestByProductLocation.values()) {
    const isAlreadyTodayIST = latest.date >= dayStart && latest.date <= dayEnd;
    if (!force && isAlreadyTodayIST) {
      skipped++;
      continue;
    }
    idsToUpdate.push(latest.id);
  }

  if (idsToUpdate.length > 0) {
    await prisma.marketPrice.updateMany({
      where: { id: { in: idsToUpdate } },
      data: { date: targetDate },
    });
  }

  const result: IstSyncResult = {
    updated: idsToUpdate.length,
    skipped,
    total: latestByProductLocation.size,
    istDate,
    targetDate: targetDate.toISOString(),
  };

  console.log(
    `✅ [IST Automation] Synced ${result.updated}/${result.total} market prices to IST date ${result.istDate} (skipped: ${result.skipped})`
  );

  return result;
};

/**
 * Backwards-compatible wrapper returning updated record count
 */
export const updateAllPricesToISTDate = async (force: boolean = false): Promise<number> => {
  const result = await syncAllMarketPricesToIST(force);
  return result.updated;
};

/**
 * Initialize IST-based daily automation for local long-running server development
 */
export const startISTDailyAutomation = (): void => {
  console.log('🚀 [IST Automation] Starting IST-based daily market price date updates...');

  updateAllPricesToISTDate(false).catch((err) => {
    console.error('❌ [IST Automation] Initial update failed:', err);
  });

  const msUntilMidnight = getMsUntilMidnightIST();
  const minutesUntilMidnight = Math.round(msUntilMidnight / 1000 / 60);
  const hoursUntilMidnight = Math.round((msUntilMidnight / 1000 / 60 / 60) * 10) / 10;

  console.log(
    `⏰ [IST Automation] Next update scheduled at midnight IST (${hoursUntilMidnight} hours / ${minutesUntilMidnight} minutes from now)`
  );

  setTimeout(() => {
    console.log('🔄 [IST Automation] Running scheduled midnight IST date update...');
    updateAllPricesToISTDate(false).catch((err) => {
      console.error('❌ [IST Automation] Scheduled update failed:', err);
    });

    setInterval(() => {
      console.log('🔄 [IST Automation] Running scheduled daily IST date update...');
      updateAllPricesToISTDate(false).catch((err) => {
        console.error('❌ [IST Automation] Recurring update failed:', err);
      });
    }, DAY_MS);
  }, msUntilMidnight);

  console.log('✅ [IST Automation] Daily automation scheduler initialized successfully');
};
