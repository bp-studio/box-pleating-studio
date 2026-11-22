#include <array>
#include <emscripten.h>
#include <emscripten/bind.h>
#include <iostream>
#include <vector>

#include "branching/csp.h"
#include "branching/tidy.h"
#include "class/problem.h"
#include "math/basinHopping.h"
#include "math/heuristics.h"
#include "math/relax.h"
#include "math/scale.h"

using namespace std;

vector<double> read_initial_vector(const emscripten::val &data, const Hierarchy &hierarchy) {
	vector<double> x;
	x.reserve(Shared::dim);
	for(int i = 0; i < Shared::flap_count; i++) {
		auto p = data["vec"][i];
		x.push_back(p["x"].as<double>());
		x.push_back(p["y"].as<double>());
	}
	x.push_back(0);
	setup_initial_scale(x, &hierarchy);
	return x;
}

/**
 * For the random layouts: free exploration by swapping branches of any size,
 * occasionally accepting slightly worse sheets.
 */
const BasinHoppingParams random_bhp = {
	.niter = 50,
	.niter_success = 16,
	.T = 0.5,
	.stepsize = 0.01,
	.step = {.interval = 5},
};

/**
 * For the variations of the current layout:
 * only swapping small branches (mixed with jiggling), so that the arrangement remains similar.
 */
const BasinHoppingParams view_bhp = {
	.niter = 50,
	.niter_success = 16,
	.T = 0,
	.stepsize = 0.01,
	.step = {.interval = 5},
	.branch_max = 8,
	.mixed = true,
};

/**
 * Run Basin-hopping for each of the randomly generated layouts.
 */
OptimizeResult solve_global(const vector<vector<double>> &initial_vectors, const Minimizer &minimizer, const Hierarchy *hierarchy) {
	double best_s = MAX_SHEET_SIZE;
	OptimizeResult best_result = {.success = false};
	bool interrupted = false;
	const int size = initial_vectors.size();
#pragma omp parallel for schedule(dynamic, 1)
	for(int i = 0; i < size; i++) {
		if(interrupted) continue;
		const auto &vec = initial_vectors[i];
		auto result = basin_hopping(vec, minimizer, hierarchy, i + 1, random_bhp, best_s, interrupted);
		if(result.success) {
			auto s = get_scale(result.x);
#pragma omp critical
			{
				if(s < best_s) {
					best_result = std::move(result);
					best_s = s;
				}
			}
		}
	}
	return best_result;
}

/**
 * Print welcome message to indicate that the WASM is ready.
 */
void init() {
	cout << "Optimizer ready" << endl;
}

/**
 * The entry function for optimizing.
 */
vector<int> solve(const emscripten::val &data, const unsigned int seed) {
	cout << R"({"event": "start", "data": null})" << endl;
	vector<int> result;

	// Initialize random number generator.
	// This improves performance and makes it easier to reproduce issues if any.
	std::srand(seed);
	cout << "Random seed: " << seed << endl;

	Problem problem(data);
	Hierarchy &main = problem.hierarchies.back();
	Minimizer minimizer = [&main](const vector<double> &x) {
		return Relaxer(&main).solve(x);
	};

	OptimizeResult sol;
	bool useView = data["useView"].as<bool>();
	if(useView) {
		auto x0 = read_initial_vector(data, main);
		bool useBH = data["useBH"].as<bool>();
		if(useBH) {
			cout << R"({"event": "cont", "data": [0, 0, 0]})" << endl;
			bool interrupted = false;
			sol = basin_hopping(x0, minimizer, &main, 1, view_bhp, MAX_SHEET_SIZE, interrupted);
		} else {
			cout << R"({"event": "pack", "data": 0})" << endl;
			auto report = [](int step) {
				cout << R"({"event": "pack", "data": )" << step << "}" << endl;
			};
			sol = Relaxer(&main).solve(x0, report);
		}
	} else {
		int random = data["random"].as<int>();
		auto initial_vectors = generate_candidate(random, problem.hierarchies);
		sol = solve_global(initial_vectors, minimizer, &main);
	}

	if(sol.success) {
		cout << "Continuous sheet size: " << get_scale(sol.x) << endl;
		auto layout = csp_solve_integer(sol.x, &main);
		if(!layout.grid.empty()) {
			tidy_layout(layout, &main);
			result = main.sheet->int_output(layout.grid, main.flaps);
		}
	}
	return result;
}

EMSCRIPTEN_BINDINGS(main) {
	emscripten::register_vector<int>("VectorInt");
	emscripten::function("init", &init);
	emscripten::function("solve", &solve);
}
