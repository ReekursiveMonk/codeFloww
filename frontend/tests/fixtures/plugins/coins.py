coins = [1, 3, 4]
amount = 6
best = [99] * (amount + 1)
best[0] = 0
for total in range(1, amount + 1):
    for c in coins:
        if c <= total and best[total - c] + 1 < best[total]:
            best[total] = best[total - c] + 1
print(best[amount])
