coins = [1, 3, 4]
amount = 6
best = [99] * (amount + 1)
best[0] = 0
for total in range(1, amount + 1):
    for coin in coins:
        if coin <= total and best[total - coin] + 1 < best[total]:
            best[total] = best[total - coin] + 1
print(best[amount])
