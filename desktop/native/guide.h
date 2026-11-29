#pragma once
#include <windows.h>
#include <stdexcept>
#include <system_error>
#include <vector>

struct HitRect { RECT box; int piece; };
static_assert(sizeof(HitRect) == 20);
inline int hitPiece(const std::vector<HitRect>& hits, POINT p) {
    for (const auto& hit : hits) if (PtInRect(&hit.box,p)) return hit.piece;
    return 0;
}
inline unsigned opacity(int piece, int hover) {
    return hover == 0 ? 160 : piece == hover ? 255 : 66;
}

// Keep one native bitmap for the life of a solution. Repaint only when the
// hovered piece changes, and only rectangles whose opacity changes.
class Guide {
    RECT bounds;
    const std::vector<BYTE>& rgba;
    std::vector<HitRect> hits;
    HDC dc{};
    HBITMAP bitmap{};
    HGDIOBJ old{};
    BYTE* bits{};
    int previous = -1;
public:
    HWND window{};
    Guide(HWND game, RECT client, const std::vector<BYTE>& source, std::vector<HitRect> boxes)
        : bounds(client), rgba(source), hits(std::move(boxes)) {
        window = CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_NOACTIVATE,
            L"Static",L"",WS_POPUP,0,0,0,0,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
        if (!window || !SetPropW(window,L"EndfieldPuzzler.Target",game)) throw std::runtime_error("overlay");
        dc = CreateCompatibleDC(nullptr);
        BITMAPINFO info{};
        info.bmiHeader = {sizeof(BITMAPINFOHEADER),client.right-client.left,client.top-client.bottom,1,32,BI_RGB};
        void* data{};
        bitmap = CreateDIBSection(dc,&info,DIB_RGB_COLORS,&data,nullptr,0);
        if (!dc || !bitmap) throw std::runtime_error("overlay");
        bits=static_cast<BYTE*>(data);
        old=SelectObject(dc,bitmap);
        memset(bits,0,size_t(client.right-client.left)*(client.bottom-client.top)*4);
        paint(0);
    }
    ~Guide() {
        DestroyWindow(window);
        SelectObject(dc,old);
        DeleteObject(bitmap);
        DeleteDC(dc);
    }
    void hover(POINT clientPoint, bool visible) {
        paint(visible ? hitPiece(hits,clientPoint) : 0);
    }
private:
    void paint(int selected) {
        if (selected==previous) return;
        const int width=bounds.right-bounds.left;
        for (const auto& hit : hits) {
            unsigned strength=opacity(hit.piece,selected);
            if (previous>=0 && opacity(hit.piece,previous)==strength) continue;
            for (LONG y=hit.box.top;y<hit.box.bottom;++y) {
                size_t i=(size_t(y)*width+hit.box.left)*4;
                for (LONG x=hit.box.left;x<hit.box.right;++x,i+=4) {
                    unsigned a=rgba[i+3]*strength/255;
                    bits[i]=BYTE(rgba[i+2]*a/255);
                    bits[i+1]=BYTE(rgba[i+1]*a/255);
                    bits[i+2]=BYTE(rgba[i]*a/255);
                    bits[i+3]=BYTE(a);
                }
            }
        }
        POINT pos{bounds.left,bounds.top}, zero{};
        SIZE size{width,bounds.bottom-bounds.top};
        BLENDFUNCTION blend{AC_SRC_OVER,0,255,AC_SRC_ALPHA};
        if (!UpdateLayeredWindow(window,nullptr,&pos,&size,dc,&zero,0,&blend,ULW_ALPHA))
            throw std::runtime_error("overlay");
        previous=selected;
    }
};
