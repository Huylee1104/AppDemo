using Microsoft.AspNetCore.Mvc;

namespace CameraTest.Controllers
{
    public class HomeController : Controller
    {
        public IActionResult Index()
        {
            return View();
        }
    }
}