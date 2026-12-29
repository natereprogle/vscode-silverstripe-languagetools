<?php

namespace App\Model;

use SilverStripe\ORM\DataObject;

/**
 * @property string $Nickname
 * @method \SilverStripe\ORM\HasManyList<Person> Friends()
 */
class Person extends DataObject
{
    use Greets;

    private static array $db = array('Name' => 'Varchar', 'Bio' => 'HTMLText');

    private static $has_many = [
        'Posts' => Post::class . '.Writer',
    ];

    public function Card()
    {
        return $this->customise(['X' => 1])->renderWith('App/ProfileCard');
    }
}
