class Item:
    def __init__(self, value):
        self.value = value
        self.link = None

head = Item(1)
head.link = Item(2)
head.link.link = Item(3)
prev = None
current = head
while current:
    following = current.link
    current.link = prev
    prev = current
    current = following
head = prev
print(head.value)
