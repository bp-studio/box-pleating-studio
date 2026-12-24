
#pragma once

#include "class/flap.h"
#include "global/global.h"
#include <vector>

using namespace std;

class Sheet {
  public:
	Sheet(const double offset): offset(offset) {}
	virtual ~Sheet() = default;

	/** The origin of the grid coordinates, in the normalized coordinates of the continuous problem. */
	const double offset;

	/**
	 * The bound constraints of the continuous problem (including the box [0, 1]) as a penalty, at a fixed scale `m`:
	 * the sum of the squared violations, with the gradient (w.r.t. the flap coordinates only) added to `grad`.
	 */
	virtual double bound_penalty(const double *x, const double m, const vector<Flap> &flaps, double *grad) const = 0;

	/////////////////////////////////////////////////////////////////////////////////////////////////////
	// Integer grid interface (used by the CSP fitter)
	/////////////////////////////////////////////////////////////////////////////////////////////////////

	/** The increment of sheet size when searching for integral solutions (2 for diagonal sheets). */
	virtual int size_step() const = 0;

	/** Round the given (real) sheet size up to the next admissible integral size. */
	virtual int ceil_size(const double size) const = 0;

	/**
	 * Whether the given flap can be placed at the integer grid location (x, y) on a sheet of the given size.
	 * The grid coordinates are the normalized coordinates minus {@link offset}, scaled by the size.
	 */
	virtual bool int_contains(const int x, const int y, const Flap &flap, const int size) const = 0;

	/**
	 * Convert an integral grid solution (2 entries per flap, no scale) to the output format,
	 * i.e. the coordinates of the flaps followed by the sheet size.
	 */
	virtual vector<int> int_output(const vector<int> &grid, const vector<Flap> &flaps) const = 0;
};
