def merge_sort(items, low, high):
    if low >= high:
        return
    mid = (low + high) // 2
    merge_sort(items, low, mid)
    merge_sort(items, mid + 1, high)

    merged = []
    left = low
    right = mid + 1
    while left <= mid and right <= high:
        if items[left] <= items[right]:
            merged.append(items[left])
            left += 1
        else:
            merged.append(items[right])
            right += 1
    while left <= mid:
        merged.append(items[left])
        left += 1
    while right <= high:
        merged.append(items[right])
        right += 1

    at = low
    for value in merged:
        items[at] = value
        at += 1


numbers = [38, 27, 43, 3, 9, 82]
merge_sort(numbers, 0, len(numbers) - 1)
print(numbers)
