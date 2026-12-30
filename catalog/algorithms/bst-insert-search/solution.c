#include <stdio.h>
#include <stdlib.h>

struct Node {
    int value;
    struct Node *left;
    struct Node *right;
};

struct Node *insert(struct Node *root, int value) {
    if (root == NULL) {
        struct Node *node = malloc(sizeof(struct Node));
        node->value = value;
        node->left = NULL;
        node->right = NULL;
        return node;
    }
    if (value < root->value) {
        root->left = insert(root->left, value);
    } else {
        root->right = insert(root->right, value);
    }
    return root;
}

int contains(struct Node *root, int value) {
    while (root != NULL) {
        if (value == root->value) {
            return 1;
        }
        root = value < root->value ? root->left : root->right;
    }
    return 0;
}

int main(void) {
    int values[] = {50, 30, 70, 20, 40};
    struct Node *root = NULL;
    for (int i = 0; i < 5; i++) {
        root = insert(root, values[i]);
    }
    printf("%d %d\n", contains(root, 40), contains(root, 60));
    return 0;
}
