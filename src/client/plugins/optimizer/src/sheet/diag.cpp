
#include "diag.h"
#include "math/scale.h"

#include <array>

Diag *Diag::instance = nullptr;

// LL, UR, UL, LR
const array<double, 4> fx = {-1, 1, -1, 1};
const array<double, 4> fy = {-1, 1, 1, -1};
const array<double, 4> v = {0.5, -1.5, -0.5, -0.5};

double Diag::bound_penalty(const double *x, const double m, const vector<Flap> &flaps, double *grad) const {
	double e = 0;
	for(int i = 0; i < (int)flaps.size(); i++) {
		const int ix = i * 2;
		const int iy = i * 2 + 1;

		// The box [0, 1]
		for(const int n: {ix, iy}) {
			const double lo = -x[n];
			const double hi = x[n] - 1;
			if(lo > 0) {
				e += lo * lo;
				grad[n] -= 2 * lo;
			} else if(hi > 0) {
				e += hi * hi;
				grad[n] += 2 * hi;
			}
		}

		// The four sides of the diamond: LL, UR, UL, LR
		const int offset = min(flaps[i].width, flaps[i].height);
		const array<int, 4> off = {-offset, offset, offset, offset};
		for(int n = 0; n < 4; n++) {
			const double c = fx[n] * x[ix] + fy[n] * x[iy] + off[n] * m + v[n];
			if(c > 0) {
				e += c * c;
				grad[ix] += 2 * c * fx[n];
				grad[iy] += 2 * c * fy[n];
			}
		}
	}
	return e;
}

/** The minimal half-size of the sheet for the flap to be placed at (x, y); the inverse of {@link Diag::int_contains}. */
int min_half(const int x, const int y, const Flap &flap) {
	const int offset = min(flap.width, flap.height);
	return max({x + y + offset, y - x + offset, x - y + offset, -x - y - offset});
}

int Diag::ceil_size(const double size) const {
	// Only even sizes are admissible, so that the origin (the center) is a grid point
	int s = int_scale(size);
	return s % 2 ? s + 1 : s;
}

bool Diag::int_contains(const int x, const int y, const Flap &flap, const int size) const {
	// This is the integral version of DiagBounds (same signs as `off` there)
	const int half = size / 2;
	const int offset = min(flap.width, flap.height);
	return -x - y <= half + offset && x + y <= half - offset && y - x <= half - offset && x - y <= half - offset;
}

vector<int> Diag::int_output(const vector<int> &grid, const vector<Flap> &flaps) const {
	// For diagonal sheet, we only output even grid size
	vector<int> result(grid);
	int half = 0;
	for(int i = 0; i < Shared::flap_count; i++) {
		half = max(half, min_half(grid[i * 2], grid[i * 2 + 1], flaps[i]));
	}
	for(auto &v: result) v += half;
	result.push_back(2 * half);
	return result;
}
