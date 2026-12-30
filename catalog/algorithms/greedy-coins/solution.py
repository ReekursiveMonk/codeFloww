coins = [25, 10, 5, 1]
amount = 63
used = []
for coin in coins:
    while amount >= coin:
        amount -= coin
        used.append(coin)
print(used)
