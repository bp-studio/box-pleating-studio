
#pragma once

#include <functional>
#include <vector>

using namespace std;

/** Evaluates the objective at `x`, writing the gradient to `grad`. */
using Objective = function<double(const double *x, double *grad)>;

struct LbfgsParams {
	/** The search stops successfully as soon as the objective reaches this value. */
	double target = 0;
	/** The maximal length (in the sup norm) of the very first step. */
	double initial_step = 1;
	int max_iter = 500;
	/** Number of correction pairs kept in memory. */
	int memory = 8;
	/** Relative decrease below which an iteration counts as stalled. */
	double stall_tol = 1e-7;
	/** Number of consecutive stalled iterations before giving up. */
	int stall_limit = 5;
};

struct LbfgsResult {
	double f;
	int iterations;
	int evaluations;
	/** Whether the objective reached {@link LbfgsParams::target}. */
	bool reached;
};

/**
 * Minimize the given (unconstrained) objective by the limited-memory BFGS method,
 * with a backtracking Armijo line search. `x` is updated in-place.
 *
 * The objectives we use are only piecewise smooth (C1 with jumps in the curvature),
 * so the Wolfe curvature condition is not enforced;
 * instead, a correction pair is skipped whenever it fails to be positive.
 */
LbfgsResult lbfgs(vector<double> &x, const Objective &objective, const LbfgsParams &params);
