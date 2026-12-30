def find(values, wanted):
    lo = 0
    hi = len(values) - 1
    while lo <= hi:
        middle = (lo + hi) // 2
        if values[middle] == wanted:
            return middle
        if values[middle] < wanted:
            lo = middle + 1
        else:
            hi = middle - 1
    return -1

print(find([1, 3, 5, 7, 9, 11, 13], 11))
