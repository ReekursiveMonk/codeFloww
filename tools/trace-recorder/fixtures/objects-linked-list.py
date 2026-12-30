class Node:
    def __init__(self, value):
        self.value = value
        self.next = None


head = Node(3)
head.next = Node(5)
head.next.next = Node(8)

total = 0
current = head
while current is not None:
    total += current.value
    current = current.next

head.value = 4
print(total)
