#include <iostream>
using namespace std;

class Shape {
public:
    virtual int area() { return 0; }
    virtual ~Shape() {}
};

class Square : public Shape {
    int side;
public:
    Square(int s) : side(s) {}
    int area() override { return side * side; }
};

int main() {
    Shape *p = new Square(5);
    cout << p->area() << endl;
    delete p;
    return 0;
}
