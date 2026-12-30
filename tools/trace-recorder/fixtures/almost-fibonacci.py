values = [1, 1]
for i in range(5):
    values.append(values[-1] + values[-2])
values.append(100)
print(values)
