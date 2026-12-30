class Node:
    def __init__(self, value):
        self.value = value
        self.next = None


ring = Node(1)
ring.next = Node(2)
ring.next.next = ring
print(ring.next.next.value)
