size = 5
buckets = [[] for _ in range(size)]

def put(key, value):
    bucket = buckets[len(key) % size]
    for pair in bucket:
        if pair[0] == key:
            pair[1] = value
            return
    bucket.append([key, value])

def get(key):
    for k, v in buckets[len(key) % size]:
        if k == key:
            return v
    return None

put('cat', 3)
put('dog', 5)
put('cat', 4)
print(get('cat'), get('dog'), get('emu'))
