items = [1, 2, 3, 4]
items[0], items[3] = items[3], items[0]
items[1], items[2] = items[2], items[1]
items.append(0)
print(items)
