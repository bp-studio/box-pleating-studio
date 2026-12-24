
#pragma once

#include "class/hierarchy.h"
#include "optimizeResult.h"

#include <vector>

using namespace std;

/** Progress callback, called with the number of steps so far. */
using cfunc = void (*)(int);

/**
 * Penalty-based local solver for the packing problem.
 *
 * For a fixed scale `m`, all the constraints are turned into a penalty energy
 * (the sum of the squared violations), which is minimized by L-BFGS;
 * the layout is feasible for `m` if and only if the energy can be brought down to zero.
 * The scale is then increased step by step (halving the step on failure),
 * which is the approach taken by most of the recent circle packing algorithms.
 *
 * Each iteration costs only one evaluation of the energy, with only the nearby pairs considered,
 * which is much cheaper than SQP methods (such as SLSQP, used previously),
 * where each iteration solves a dense least squares problem with all the pairs as constraints.
 */
class Relaxer {
  public:
	Relaxer(const Hierarchy *hierarchy): hierarchy(hierarchy) {}

	/**
	 * Find a locally maximal scale, starting from the given vector (the last entry being the scale).
	 * The starting scale is lowered first if it is not attainable.
	 */
	OptimizeResult solve(vector<double> x, cfunc callback = nullptr) const;

	/** The normalized penalty energy at the fixed scale `m`, with the gradient w.r.t. the flap coordinates. */
	double energy(const double *p, const double m, double *grad) const;

  private:
	const Hierarchy *hierarchy;

	/**
	 * Verlet neighbor list: the indices (in the distance map) of the pairs that could possibly overlap,
	 * namely those within `m * dist + skin` of each other at the reference positions.
	 * As the distance between two flaps changes no faster than their positions,
	 * the list remains valid as long as the two largest displacements (since the reference) sum to less than the skin.
	 * Since the excluded pairs contribute nothing to the energy, the results are exactly the same as without the list.
	 *
	 * These are cached states (hence mutable), so a Relaxer instance must not be shared across threads.
	 */
	mutable vector<int> neighbors;
	mutable vector<double> reference;
	mutable double reference_m = 0;

	/** Rebuild {@link neighbors} if it is not valid for the given positions and scale. */
	void update_neighbors(const double *p, const double m) const;

	/** Try to remove all violations at scale `m`; `p` is updated in either case. */
	bool settle(vector<double> &p, const double m) const;
};
