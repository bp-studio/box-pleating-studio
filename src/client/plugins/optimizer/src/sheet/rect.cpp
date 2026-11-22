
#include "rect.h"
#include "math/scale.h"

Rect *Rect::instance = nullptr;

double Rect::bound_penalty(const double *x, const double m, const vector<Flap> &flaps, double *grad) const {
	double e = 0;
	for(int i = 0; i < (int)flaps.size(); i++) {
		const int size[2] = {flaps[i].width, flaps[i].height};
		for(int k = 0; k < 2; k++) {
			const int n = i * 2 + k;
			const double lo = -x[n];
			const double hi = x[n] + size[k] * m - 1;
			if(lo > 0) {
				e += lo * lo;
				grad[n] -= 2 * lo;
			} else if(hi > 0) {
				e += hi * hi;
				grad[n] += 2 * hi;
			}
		}
	}
	return e;
}

int Rect::ceil_size(const double size) const {
	return int_scale(size);
}

bool Rect::int_contains(const int x, const int y, const Flap &flap, const int size) const {
	return x >= 0 && y >= 0 && x + flap.width <= size && y + flap.height <= size;
}

vector<int> Rect::int_output(const vector<int> &grid, const vector<Flap> &flaps) const {
	vector<int> result(grid);
	int max = 0;
	for(int i = 0; i < Shared::flap_count; i++) {
		max = std::max({max, grid[i * 2] + flaps[i].width, grid[i * 2 + 1] + flaps[i].height});
	}
	result.push_back(max);
	return result;
}
