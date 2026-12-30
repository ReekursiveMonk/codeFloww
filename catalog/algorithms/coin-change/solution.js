const coins = [1, 3, 4];
const amount = 6;
const best = new Array(amount + 1).fill(99);
best[0] = 0;
for (let total = 1; total <= amount; total++) {
  for (const coin of coins) {
    if (coin <= total && best[total - coin] + 1 < best[total]) {
      best[total] = best[total - coin] + 1;
    }
  }
}
console.log(best[amount]);
