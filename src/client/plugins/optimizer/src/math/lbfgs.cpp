
#include "lbfgs.h"

#include <algorithm>
#include <cmath>

namespace {
	double dot(const vector<double> &a, const vector<double> &b) {
		double s = 0;
		for(size_t i = 0; i < a.size(); i++) s += a[i] * b[i];
		return s;
	}

	double sup_norm(const vector<double> &a) {
		double s = 0;
		for(double v: a) s = max(s, abs(v));
		return s;
	}

	constexpr double ARMIJO_C = 1e-4;
	constexpr int MAX_BACKTRACK = 40;
}

LbfgsResult lbfgs(vector<double> &x, const Objective &objective, const LbfgsParams &params) {
	const size_t n = x.size();
	const int mem = params.memory;

	vector<double> g(n);
	vector<double> d(n);
	vector<double> x_new(n);
	vector<double> g_new(n);
	vector<double> alpha(mem);
	vector<vector<double>> s(mem, vector<double>(n));
	vector<vector<double>> y(mem, vector<double>(n));
	vector<double> rho(mem);
	int count = 0; // Number of stored pairs
	int head = 0; // Index of the next slot to write

	double f = objective(x.data(), g.data());
	int evals = 1;
	int stalled = 0;
	int iter = 0;
	for(; iter < params.max_iter; iter++) {
		if(f <= params.target) return {f, iter, evals, true};

		// Two-loop recursion: d = -H g
		for(size_t i = 0; i < n; i++) d[i] = -g[i];
		for(int k = 0; k < count; k++) {
			int idx = (head - 1 - k + mem) % mem;
			alpha[idx] = rho[idx] * dot(s[idx], d);
			for(size_t i = 0; i < n; i++) d[i] -= alpha[idx] * y[idx][i];
		}
		if(count > 0) {
			int last = (head - 1 + mem) % mem;
			double gamma = 1.0 / (rho[last] * dot(y[last], y[last]));
			for(size_t i = 0; i < n; i++) d[i] *= gamma;
		} else {
			double norm = sup_norm(d);
			if(norm == 0) break;
			double scale = params.initial_step / norm;
			for(size_t i = 0; i < n; i++) d[i] *= scale;
		}
		for(int k = count - 1; k >= 0; k--) {
			int idx = (head - 1 - k + mem) % mem;
			double beta = rho[idx] * dot(y[idx], d);
			for(size_t i = 0; i < n; i++) d[i] += (alpha[idx] - beta) * s[idx][i];
		}

		double slope = dot(g, d);
		if(slope >= 0) {
			// Not a descent direction (should be rare); restart from steepest descent.
			if(count == 0) break;
			count = 0;
			continue;
		}

		// Backtracking line search
		double step = 1;
		double f_new = 0;
		bool found = false;
		for(int t = 0; t < MAX_BACKTRACK; t++) {
			for(size_t i = 0; i < n; i++) x_new[i] = x[i] + step * d[i];
			f_new = objective(x_new.data(), g_new.data());
			evals++;
			if(f_new <= f + ARMIJO_C * step * slope) {
				found = true;
				break;
			}
			step *= 0.5;
		}
		if(!found) {
			if(count == 0) break;
			count = 0; // Discard the curvature information and retry with steepest descent.
			continue;
		}

		// Update the correction pairs
		auto &sv = s[head];
		auto &yv = y[head];
		for(size_t i = 0; i < n; i++) {
			sv[i] = x_new[i] - x[i];
			yv[i] = g_new[i] - g[i];
		}
		double sy = dot(sv, yv);
		if(sy > 1e-12 * dot(yv, yv)) {
			rho[head] = 1.0 / sy;
			head = (head + 1) % mem;
			count = min(count + 1, mem);
		}

		stalled = f - f_new <= params.stall_tol * abs(f) ? stalled + 1 : 0;
		swap(x, x_new);
		swap(g, g_new);
		f = f_new;
		if(stalled >= params.stall_limit) {
			iter++;
			break;
		}
	}
	return {f, iter, evals, f <= params.target};
}
