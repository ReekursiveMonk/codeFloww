def merge_sort(items, low, high):
    if high - low < 2:
        return
    mid = (low + high) // 2
    merge_sort(items, low, mid)
    merge_sort(items, mid, high)
    merged = []
    i, j = low, mid
    while i < mid and j < high:
        if items[i] <= items[j]:
            merged.append(items[i])
            i += 1
        else:
            merged.append(items[j])
            j += 1
    merged += items[i:mid] + items[j:high]
    items[low:high] = merged

data = [38, 27, 43, 3, 9]
merge_sort(data, 0, len(data))
print(data)
