#!/usr/bin/env node

/**
 * IST Daily Date Update Script
 * Updates the date of all currently present market prices (latest per product-location)
 * to today's IST date without creating duplicate rows.
 */

const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function getCurrentISTTime() {
  return new Date(Date.now() + IST_OFFSET_MS);
}

function getStartOfISTDay() {
  const istNow = getCurrentISTTime();
  const istStart = new Date(istNow);
  istStart.setUTCHours(0, 0, 0, 0);
  return new Date(istStart.getTime() - IST_OFFSET_MS);
}

function getNoonOfISTDay() {
  return new Date(getStartOfISTDay().getTime() + 12 * 60 * 60 * 1000);
}

function getEndOfISTDay() {
  return new Date(getStartOfISTDay().getTime() + DAY_MS - 1);
}

async function updatePricesToISTDaily() {
  try {
    const istNow = getCurrentISTTime();
    const dayStart = getStartOfISTDay();
    const dayEnd = getEndOfISTDay();
    const targetDate = getNoonOfISTDay();
    const istDate = istNow.toISOString().split('T')[0];

    console.log('🕐 Current IST time:', istNow.toISOString());
    console.log('📅 Target IST date:', istDate);

    const marketPrices = await prisma.marketPrice.findMany({
      select: {
        id: true,
        productId: true,
        location: true,
        date: true,
      },
      orderBy: { date: 'desc' },
    });

    const latestByProductLocation = new Map();
    for (const price of marketPrices) {
      const key = `${price.productId}::${price.location || ''}`;
      if (!latestByProductLocation.has(key)) {
        latestByProductLocation.set(key, price);
      }
    }

    const idsToUpdate = [];
    let skippedCount = 0;

    for (const latest of latestByProductLocation.values()) {
      if (latest.date >= dayStart && latest.date <= dayEnd) {
        skippedCount++;
      } else {
        idsToUpdate.push(latest.id);
      }
    }

    if (idsToUpdate.length > 0) {
      await prisma.marketPrice.updateMany({
        where: { id: { in: idsToUpdate } },
        data: { date: targetDate },
      });
    }

    console.log(
      `✅ Updated: ${idsToUpdate.length}, Skipped (already ${istDate} IST): ${skippedCount}, Total: ${latestByProductLocation.size}`
    );
    return idsToUpdate.length;
  } finally {
    await prisma.$disconnect();
  }
}

updatePricesToISTDaily()
  .then((count) => {
    console.log(`🎉 Done! Updated ${count} records to IST date.`);
    process.exit(0);
  })
  .catch((error) => {
    console.error('❌ Failed:', error);
    process.exit(1);
  });
