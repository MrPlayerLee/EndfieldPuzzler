#include <cstring>
#include "../native/guide.h"
#include <cassert>
int main() {
    std::vector<HitRect> hits{{{0,0,25,25},1},{{25,0,50,25},2},{{100,0,140,40},1}};
    for (POINT p : {POINT{3,8},POINT{115,25}}) {
        const int selected=hitPiece(hits,p);
        assert(selected==1 && opacity(1,selected)>opacity(1,0));
        assert(opacity(2,selected)<opacity(2,0));
    }
    assert(hitPiece(hits,{25,0})==2);
    assert(hitPiece(hits,{70,20})==0);
    assert(opacity(1,0)==opacity(2,0));
}
